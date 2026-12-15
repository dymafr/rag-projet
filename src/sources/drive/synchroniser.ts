// Synchroniser un dossier Google Drive avec le miroir local (chapitre 16, leçon 2). On parcourt le dossier et ses
// sous-dossiers ; chaque Google Doc est exporté en Markdown, chaque PDF téléchargé ; les autres formats sont signalés
// et laissés de côté. Un fichier dont la version n'a pas changé n'est pas relu : relancer la synchronisation après une
// coupure reprend là où elle s'était arrêtée, sans rien refaire
import { access } from "node:fs/promises";
import type { Metadonnees } from "../../ingestion/metadonnees.ts";
import { DOSSIER, ErreurDrive, GOOGLE_DOC, passagere, PDF, type ClientDrive, type FichierDrive } from "./api.ts";
import type { ConfigDrive } from "./config.ts";
import type { EtatDrive } from "./etat.ts";
import { ecrireDansLeMiroir, idDuDocument, MIROIR, metadonneesDrive, retirerDuMiroir } from "./miroir.ts";

// Le niveau d'accès d'un fichier dans Rhéa, ou la raison de ne pas le prendre : il vient de ses droits (droits.ts)
export type Acces = (fichier: FichierDrive) => Promise<{ niveau: Metadonnees["acces"] } | { refus: string }>;

export type Bilan = { ajoutes: string[]; modifies: string[]; retires: string[]; ignores: string[]; refuses: string[]; erreurs: string[]; inchanges: number };
export const bilanVide = (): Bilan => ({ ajoutes: [], modifies: [], retires: [], ignores: [], refuses: [], erreurs: [], inchanges: 0 });

export type Synchronisation = {
  client: ClientDrive;
  config: ConfigDrive;
  etat: EtatDrive;
  acces: Acces;
  enregistrer: (etat: EtatDrive) => Promise<void>;
  racine?: string; // le miroir ; corpus/drive par défaut
  // Relire chaque fichier, même inchangé : après un changement de la traduction des droits ou de config/drive.json, que
  // la version des fichiers ne reflète pas
  relire?: boolean;
};

const existe = (chemin: string) => access(chemin).then(() => true, () => false);

// Le sous-dossier de premier niveau qui contient un dossier (Politiques, FAQ…) : il donne le type des documents
function sousDossier(etat: EtatDrive, dossier: string): string | null {
  let courant = dossier;
  for (;;) {
    const d = etat.dossiers[courant];
    if (!d || d.parent === null) return null; // la racine : pas de sous-dossier
    if (d.parent === etat.dossier) return d.nom;
    courant = d.parent;
  }
}

// Un fichier : le relire s'il a changé, puis l'écrire dans le miroir, ou l'en retirer s'il n'a plus sa place dans Rhéa
export async function traiter(s: Synchronisation, fichier: FichierDrive, dossier: string, bilan: Bilan) {
  const connu = s.etat.fichiers[fichier.id];
  if (!s.relire && connu && connu.version === fichier.version && connu.dossier === dossier && (connu.chemin === null || (await existe(connu.chemin)))) {
    bilan.inchanges++;
    return;
  }
  const suivi = { document: idDuDocument(fichier.id), nom: fichier.name, mimeType: fichier.mimeType, version: fichier.version ?? "", dossier, modifie: fichier.modifiedTime, lu: new Date().toISOString() };
  const ecarter = async (raison: string, liste: string[]) => {
    // Il était dans le miroir : il en sort, c'est un retrait. Le compter, sinon rien ne réindexe et il reste dans l'index
    if (connu?.chemin) {
      await retirerDuMiroir(connu.chemin);
      bilan.retires.push(`${connu.document} ${connu.nom}`);
    }
    s.etat.fichiers[fichier.id] = { ...suivi, chemin: null, acces: null, refus: raison };
    liste.push(`${fichier.name} : ${raison}`);
  };
  if (fichier.mimeType !== GOOGLE_DOC && fichier.mimeType !== PDF) return ecarter(`format non pris en charge (${fichier.mimeType})`, bilan.ignores);
  const droit = await s.acces(fichier);
  if ("refus" in droit) return ecarter(droit.refus, bilan.refuses);
  try {
    const contenu = fichier.mimeType === GOOGLE_DOC ? await s.client.exporter(fichier.id) : await s.client.telecharger(fichier.id);
    const metadonnees = metadonneesDrive(fichier, sousDossier(s.etat, dossier), typeof contenu === "string" ? contenu : "", droit.niveau, s.config);
    const chemin = await ecrireDansLeMiroir(metadonnees, fichier.mimeType, contenu, s.racine ?? MIROIR);
    // Renommé ou converti dans l'autre format : l'ancien fichier du miroir s'en va
    if (connu?.chemin && connu.chemin !== chemin) await retirerDuMiroir(connu.chemin);
    s.etat.fichiers[fichier.id] = { ...suivi, chemin, acces: droit.niveau };
    (connu?.chemin ? bilan.modifies : bilan.ajoutes).push(`${metadonnees.id} ${fichier.name} (${droit.niveau})`);
  } catch (erreur) {
    // Une erreur qui ne passera pas en réessayant (fichier trop gros pour l'export, introuvable) : on note, et on continue.
    // Une erreur passagère qui dure (quota, panne) remonte : la synchronisation s'arrête, et reprendra plus tard
    // Statut 0 (Drive muet dans le délai, réseau coupé) : la synchronisation s'arrête aussi
    if (!(erreur instanceof ErreurDrive) || erreur.statut === 0 || passagere(erreur)) throw erreur;
    bilan.erreurs.push(`${fichier.name} : ${erreur.message}`);
  }
}

// Un fichier qui n'est plus dans le dossier (supprimé, déplacé ailleurs, devenu invisible) : il quitte le miroir, donc Rhéa
export async function oublier(etat: EtatDrive, id: string, bilan: Bilan) {
  const connu = etat.fichiers[id];
  if (!connu) return;
  if (connu.chemin) {
    await retirerDuMiroir(connu.chemin);
    bilan.retires.push(`${connu.document} ${connu.nom}`);
  }
  delete etat.fichiers[id];
}

// Parcourir un dossier et tous ses sous-dossiers, et traiter chaque fichier ; vus : ce qu'on y a rencontré
async function parcourir(s: Synchronisation, depart: string, bilan: Bilan, vus = { fichiers: new Set<string>(), dossiers: new Set<string>([depart]) }) {
  const aParcourir = [depart];
  while (aParcourir.length > 0) {
    const dossier = aParcourir.shift()!;
    for await (const fichier of s.client.contenuDu(dossier)) {
      if (fichier.mimeType === DOSSIER) {
        s.etat.dossiers[fichier.id] = { nom: fichier.name, parent: dossier };
        vus.dossiers.add(fichier.id);
        aParcourir.push(fichier.id);
        continue;
      }
      vus.fichiers.add(fichier.id);
      await traiter(s, fichier, dossier, bilan);
      await s.enregistrer(s.etat);
    }
  }
  return vus;
}

// La synchronisation complète : tout le dossier, puis le ménage de ce qui a disparu depuis la dernière fois
export async function synchroniserTout(s: Synchronisation): Promise<Bilan> {
  const bilan = bilanVide();
  // Le repère des changements (leçon 4) se prend avant de lister : ce qui change pendant le parcours sera dans la liste
  // des changements, et rien ne se perd entre les deux
  s.etat.jeton ??= await s.client.jetonDeDepart();
  s.etat.dossiers[s.config.dossier] = { nom: "", parent: null };
  const vus = await parcourir(s, s.config.dossier, bilan);
  for (const id of Object.keys(s.etat.fichiers)) if (!vus.fichiers.has(id)) await oublier(s.etat, id, bilan);
  for (const id of Object.keys(s.etat.dossiers)) if (!vus.dossiers.has(id)) delete s.etat.dossiers[id];
  await s.enregistrer(s.etat);
  return bilan;
}

// Leçon 4 : un dossier qui quitte le dossier synchronisé (supprimé, déplacé ailleurs) emporte tout ce qu'il contient
async function oublierLeDossier(s: Synchronisation, id: string, bilan: Bilan) {
  const dedans = (dossier: string): boolean => dossier === id || (s.etat.dossiers[dossier]?.parent != null && dedans(s.etat.dossiers[dossier].parent!));
  for (const [fichier, suivi] of Object.entries(s.etat.fichiers)) if (dedans(suivi.dossier)) await oublier(s.etat, fichier, bilan);
  for (const dossier of Object.keys(s.etat.dossiers)) if (dossier !== id && dedans(dossier)) delete s.etat.dossiers[dossier];
  delete s.etat.dossiers[id];
}

// Leçon 4 : ne traiter que ce qui a changé depuis le repère, puis avancer le repère. La liste des changements couvre tout
// ce que voit le compte de service : on ne garde que ce qui est (ou était) dans le dossier synchronisé
export async function suivreLesChangements(s: Synchronisation): Promise<Bilan> {
  if (!s.etat.jeton) throw new Error("Aucun repère des changements : lancez d'abord une synchronisation complète (npm run drive -- synchroniser)");
  const bilan = bilanVide();
  const { changements, prochain } = await s.client.changements(s.etat.jeton);
  // Le dernier changement de chaque fichier suffit : il donne son état actuel. Les dossiers d'abord, puisqu'un fichier
  // peut arriver dans un dossier qui vient d'arriver lui aussi
  const derniers = [...new Map(changements.map((c) => [c.fileId, c])).values()];
  derniers.sort((a, b) => Number(b.file?.mimeType === DOSSIER) - Number(a.file?.mimeType === DOSSIER));
  for (const { fileId, removed, file } of derniers) {
    const parent = file?.parents?.[0];
    const dansLeDossier = parent !== undefined && parent in s.etat.dossiers;
    if (fileId === s.config.dossier) continue; // la racine elle-même (renommée, repartagée) : rien à faire
    if (file?.mimeType === DOSSIER) {
      const connu = s.etat.dossiers[fileId];
      if (removed || file.trashed || !dansLeDossier) {
        if (connu) await oublierLeDossier(s, fileId, bilan);
      } else if (!connu || connu.nom !== file.name || connu.parent !== parent) {
        // Arrivé avec son contenu, renommé (le type de ses documents peut changer) ou déplacé : on le relit en entier
        s.etat.dossiers[fileId] = { nom: file.name, parent: parent! };
        await parcourir({ ...s, relire: true }, fileId, bilan);
      }
    } else if (removed || !file || file.trashed || !dansLeDossier) {
      // Supprimé, invisible pour le compte, ou hors du dossier ; pour un fichier qui n'a jamais été à nous, rien à faire
      if (s.etat.dossiers[fileId]) await oublierLeDossier(s, fileId, bilan);
      else await oublier(s.etat, fileId, bilan);
    } else {
      await traiter(s, file, parent!, bilan);
    }
    await s.enregistrer(s.etat);
  }
  // Le repère n'avance qu'une fois tout traité : après une coupure, on reprend au même repère, et refaire un changement
  // déjà fait ne change rien (la version d'un fichier déjà relu n'a pas bougé)
  s.etat.jeton = prochain;
  await s.enregistrer(s.etat);
  return bilan;
}
