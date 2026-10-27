// Le faux Drive de Kalyo (chapitre 16), pour essayer la synchronisation sans compte Google : un serveur local qui répond
// comme l'API Drive, avec le dossier de src/sources/drive/scenario.ts. On le modifie en tapant des commandes dans son
// terminal, comme un collègue modifierait Drive ; dans un autre terminal, npm run drive voit les changements.
// Lancement : npm run drive:faux   puis, dans un autre terminal :
//             DRIVE_ADRESSE=http://127.0.0.1:4555 DRIVE_DOSSIER=<le dossier affiché> npm run drive -- synchroniser
import { createInterface } from "node:readline/promises";
import { DOSSIER } from "../sources/drive/api.ts";
import { FauxDrive } from "../sources/drive/faux-drive.ts";
import { scenarioKalyo } from "../sources/drive/scenario.ts";

const drive = new FauxDrive();
const { racine } = scenarioKalyo(drive);
const adresse = await drive.demarrer(Number(process.env.FAUX_DRIVE_PORT ?? 4555));
console.log(`Faux Drive sur ${adresse}, dossier ${racine}`);

const AIDE = `Commandes (n : le numéro de liste) :
  liste                       ce que contient le Drive
  modifier n                  ajouter une ligne à un Google Doc
  renommer n nouveau nom      renommer un fichier
  partager n groupe adresse   donner la lecture à un groupe (personne adresse : à une personne ; domaine nom : au domaine)
  retirer n adresse           retirer ce partage
  deplacer n n-du-dossier     ranger le fichier dans un autre dossier
  supprimer n                 mettre à la corbeille
  cacher n                    retirer à Rhéa l'accès au fichier
  nouveau n-du-dossier nom    créer un Google Doc (partagé avec le domaine)
  panne k                     les k prochaines requêtes échouent (429, quota dépassé)
  quitter`;
console.log(AIDE);

const lignes = createInterface({ input: process.stdin, output: process.stdout });
const element = (n: string) => {
  const e = drive.liste()[Number(n) - 1];
  if (!e) throw new Error(`pas d'élément ${n} : tapez liste`);
  return e;
};
for await (const ligne of lignes) {
  const [commande, n, ...reste] = ligne.trim().split(/\s+/);
  const texte = reste.join(" ");
  try {
    if (!commande) continue;
    if (commande === "quitter") break;
    if (commande === "liste") {
      drive.liste().forEach((e, i) => {
        const dossier = e.parent ? drive.liste().find((d) => d.id === e.parent)?.nom : "";
        console.log(`${String(i + 1).padStart(3)}  ${e.type === DOSSIER ? "dossier " : "        "}${e.nom}${dossier ? `  (dans ${dossier})` : ""}  ${e.etat}`);
      });
    } else if (commande === "modifier") {
      drive.modifier(element(n).id, `${await lireContenu(element(n).id)}\n\nMis à jour le ${new Date().toLocaleString("fr-FR")}.`);
    } else if (commande === "renommer") drive.renommer(element(n).id, texte);
    else if (commande === "partager") {
      const [qui, valeur] = reste;
      const types = { groupe: "group", personne: "user", domaine: "domain" } as const;
      const type = types[qui as keyof typeof types];
      if (!type || !valeur) throw new Error("partager n groupe|personne|domaine adresse");
      drive.partager(element(n).id, type === "domain" ? { type, role: "reader", domain: valeur } : { type, role: "reader", emailAddress: valeur });
    } else if (commande === "retirer") drive.retirerPartage(element(n).id, texte);
    else if (commande === "deplacer") drive.deplacer(element(n).id, element(reste[0]).id);
    else if (commande === "supprimer") drive.supprimer(element(n).id);
    else if (commande === "cacher") drive.cacher(element(n).id);
    else if (commande === "nouveau") drive.doc(texte, element(n).id, `# ${texte}\n\nUn document créé pendant la démonstration.`, [{ type: "domain", role: "reader", domain: "kalyo.example" }]);
    else if (commande === "panne") drive.pannes = Number(n);
    else console.log(AIDE);
    if (commande !== "liste" && commande in { modifier: 1, renommer: 1, partager: 1, retirer: 1, deplacer: 1, supprimer: 1, cacher: 1, nouveau: 1 }) console.log("fait");
  } catch (erreur) {
    console.log((erreur as Error).message);
  }
}
lignes.close();
await drive.arreter();

// Le texte d'un Google Doc du faux Drive, lu comme le ferait Rhéa
async function lireContenu(id: string): Promise<string> {
  const reponse = await fetch(`${adresse}/drive/v3/files/${id}/export?mimeType=text/markdown`, { headers: { authorization: `Bearer ${drive.jeton}` } });
  if (!reponse.ok) throw new Error("seul un Google Doc se modifie ici");
  return reponse.text();
}
