// Rhéa et la boîte du service RH (chapitre 16, leçon 5). Rhéa lit les fils du libellé RH et prépare dans chacun un brouillon
// de réponse, que le service relit et envoie lui-même. Le serveur de Rhéa doit tourner (npm run serveur) : c'est lui qui
// répond, par POST /ask, comme dans l'interface
// Lancement : npm run gmail -- autoriser                    une fois : ouvrir l'accès à la boîte (OAuth, dans le navigateur)
//             npm run gmail -- preparer                     un passage : un brouillon par question nouvelle
//             npm run gmail -- etat                         ce que Rhéa sait de la boîte
//             npm run gmail -- adresse <email> <matricule>  ajouter une adresse à l'annuaire (un compte de test)
//             npm run gmail -- exemples                     insérer dix questions d'exemple (libellé RH), sans doublon
//             npm run gmail -- exemples retirer             les mettre à la corbeille, avec leurs fils
// Le vrai Gmail : secrets/gmail-client.json (le client OAuth) et secrets/gmail-jeton.json (écrit par autoriser).
// Le faux Gmail des démonstrations (npm run gmail:faux) : GMAIL_ADRESSE=http://127.0.0.1:4556. RHEA_ADRESSE : l'adresse
// du serveur de Rhéa (par défaut http://127.0.0.1:3000)
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { rheaParHttp } from "../api/client.ts";
import { cleDuJournal, pseudonyme } from "../agent/journal.ts";
import { pool } from "../db.ts";
import { caviarder } from "../ingestion/secrets.ts";
import { proposerUneCorrection } from "../observabilite/candidats.ts";
import { creerObservations, sansMatricule } from "../observabilite/observations.ts";
import { lireAnnuaire, masquer } from "../rgpd/minimisation.ts";
import { associerAdresse } from "../rh/adresses.ts";
import type { EtatDrive } from "../sources/drive/etat.ts";
import { ETAT_DRIVE } from "../sources/drive/etat.ts";
import { liensDrive } from "../sources/drive/liens.ts";
import { ClientGmail } from "../sources/gmail/api.ts";
import { lireConfigGmail } from "../sources/gmail/config.ts";
import { enregistrerEtatGmail, lireEtatGmail } from "../sources/gmail/etat.ts";
import { EXEMPLES, insererLesExemples, retirerLesExemples } from "../sources/gmail/exemples.ts";
import { autoriser, jetonGmail } from "../sources/gmail/jeton.ts";
import { preparerLesBrouillons, type BilanGmail } from "../sources/gmail/preparer.ts";

const { positionals } = parseArgs({ allowPositionals: true });
const [commande, ...args] = positionals;

try {
  if (commande === "autoriser") {
    const { portees } = await autoriser();
    console.log(`Accès accordé (${portees}) ; jeton gardé dans secrets/, jamais affiché`);
  } else if (commande === "adresse") {
    const [email, matricule] = args;
    if (!email || !/^K\d{4}$/.test(matricule ?? "")) throw new Error("Attendu : npm run gmail -- adresse <email> <matricule>");
    await associerAdresse(pool, email, matricule);
    console.log(`${email.toLowerCase()} → ${matricule} dans l'annuaire`);
  } else if (commande === "etat") {
    const etat = await lireEtatGmail();
    const fils = Object.entries(etat.fils);
    console.log(`Boîte ${etat.boite ?? "pas encore lue"} : ${fils.length} fil(s) suivis`);
    for (const [id, f] of fils) console.log(`  ${id}  ${f.etat.padEnd(9)} ${f.sujet ?? ""}${f.raison ? `  (${f.raison})` : ""}`);
  } else if (commande === "exemples") {
    // Des courriels insérés dans la boîte (users.messages.insert), jamais envoyés : la boîte de test se remplit sans filtre
    const client = await clientGmail();
    if (args[0] === "retirer") {
      const { retires } = await retirerLesExemples(client);
      for (const r of retires) console.log(`  corbeille  ${r}`);
      console.log(`${retires.length} fil(s) d'exemple à la corbeille (récupérables 30 jours dans Gmail)`);
    } else {
      const config = await lireConfigGmail();
      const { inseres, deja } = await insererLesExemples(client, config.libelle);
      for (const r of inseres) console.log(`  inséré    ${r}`);
      if (deja.length) console.log(`  déjà là   ${deja.map((d) => d.split(" ")[0]).join(", ")}`);
      console.log(`${inseres.length} exemple(s) inséré(s) sous le libellé ${config.libelle}, ${deja.length} déjà dans la boîte (sur ${EXEMPLES.length})`);
    }
  } else if (commande === "preparer") {
    const debut = performance.now();
    const config = await lireConfigGmail();
    const client = await clientGmail();
    const drive = await readFile(ETAT_DRIVE, "utf8").then((t) => JSON.parse(t) as EtatDrive, () => null); // pas de Drive : pas de liens
    const etat = await lireEtatGmail();
    const bilan = await preparerLesBrouillons({
      client,
      config,
      etat,
      rhea: rheaParHttp(process.env.RHEA_ADRESSE ?? "http://127.0.0.1:3000"),
      annuaire: async (email) => {
        const { rows } = await pool.query<{ matricule: string; prenom: string }>(
          "SELECT s.matricule, s.prenom FROM adresses a JOIN salaries s USING (matricule) WHERE a.email = $1",
          [email],
        );
        return rows[0] ?? null;
      },
      lien: liensDrive(drive),
      enregistrer: enregistrerEtatGmail,
      // Leçon 7 : un brouillon corrigé avant l'envoi devient une question candidate, sous pseudonyme comme celles de l'interface
      // (secrets caviardés, matricules sous pseudonyme, noms des salariés masqués) : la table se relit, et reste trois mois
      corrige: async (c) => {
        await creerObservations(pool);
        const [cle, noms] = await Promise.all([cleDuJournal(), lireAnnuaire().catch(() => [])]);
        const anonyme = (texte: string) => masquer(sansMatricule(caviarder(texte).texte, (m) => pseudonyme(m, cle)), noms).texte;
        await proposerUneCorrection(pool, { observation: c.observation, question: anonyme(c.question), proposee: anonyme(c.proposee), envoyee: anonyme(c.envoyee) });
      },
    });
    afficher(bilan);
    // Leçon 6 : le passage, pour l'état des synchronisations dans l'interface
    const { brouillons, aLaMain, reportes, erreurs } = bilan;
    etat.dernier = { quand: new Date().toISOString(), duree_ms: Math.round(performance.now() - debut), brouillons: brouillons.length, aLaMain: aLaMain.length, reportes: reportes.length, erreurs: erreurs.length };
    await enregistrerEtatGmail(etat);
    // En dernier, le résumé : c'est la ligne que le travailleur garde de chaque étape
    console.log(`Boîte RH lue en ${((performance.now() - debut) / 1000).toFixed(1)} s : ${bilan.brouillons.length} brouillon(s) préparé(s), ${bilan.aLaMain.length} pour un humain${bilan.corriges.length ? `, ${bilan.corriges.length} correction(s) proposée(s)` : ""}`);
  } else {
    throw new Error("Attendu : npm run gmail -- autoriser | preparer | etat | adresse <email> <matricule> | exemples [retirer]");
  }
} finally {
  await pool.end();
}

// Le client de la boîte : le faux Gmail si GMAIL_ADRESSE est donnée, sinon le vrai, avec le jeton de npm run gmail -- autoriser
async function clientGmail(): Promise<ClientGmail> {
  const jeton = process.env.GMAIL_ADRESSE ? async () => process.env.GMAIL_JETON_DE_TEST ?? "jeton-de-test" : await jetonGmail();
  return new ClientGmail({ jeton, ...(process.env.GMAIL_ADRESSE && { adresse: process.env.GMAIL_ADRESSE }) });
}

function afficher(b: BilanGmail) {
  const liste = (titre: string, elements: string[]) => {
    if (elements.length === 0) return;
    console.log(`${titre} (${elements.length}) :`);
    for (const e of elements) console.log(`  ${e}`);
  };
  liste("Brouillons préparés", b.brouillons);
  liste("Pour un humain, sans brouillon", b.aLaMain);
  liste("Déjà répondus", b.repondus);
  liste("Corrigés avant l'envoi, proposés comme cas d'évaluation (npm run retours)", b.corriges);
  liste("Reportés", b.reportes);
  liste("Erreurs", b.erreurs);
  console.log(`Inchangés : ${b.inchanges}`);
}
