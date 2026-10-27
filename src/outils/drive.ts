// Synchroniser le dossier Google Drive de Kalyo avec le corpus de Rhéa (chapitre 16). Le miroir s'écrit dans corpus/drive ;
// ensuite, l'ingestion, le découpage et l'indexation habituels (npm run tache -- reindexer, ou --reindexer ici)
// Lancement : npm run drive -- synchroniser [--reindexer]   tout le dossier (leçon 2) ; --relire : même les fichiers
//             inchangés (après avoir modifié config/drive.json, leçon 3)
//             npm run drive -- etat                         ce que Rhéa sait du dossier
// Le vrai Drive : GOOGLE_APPLICATION_CREDENTIALS (le fichier de clé du compte de service) et DRIVE_DOSSIER.
// Le faux Drive des démonstrations (npm run drive:faux) : DRIVE_ADRESSE=http://127.0.0.1:4555
import { parseArgs } from "node:util";
import { ClientDrive } from "../sources/drive/api.ts";
import { lireConfigDrive } from "../sources/drive/config.ts";
import { accesParLesDroits } from "../sources/drive/droits.ts";
import { enregistrerEtat, lireEtat } from "../sources/drive/etat.ts";
import { jetonDuCompteDeService } from "../sources/drive/jeton.ts";
import { synchroniserTout, type Bilan } from "../sources/drive/synchroniser.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { reindexer: { type: "boolean", default: false }, relire: { type: "boolean", default: false } } });
const [commande] = positionals;
const config = await lireConfigDrive();
const etat = await lireEtat(config.dossier);

if (commande === "etat") {
  const fichiers = Object.values(etat.fichiers);
  console.log(`Dossier ${config.dossier} : ${Object.keys(etat.dossiers).length} dossier(s), ${fichiers.length} fichier(s) suivis, repère des changements ${etat.jeton ?? "aucun"}`);
  for (const f of fichiers) console.log(`  ${f.document}  ${(f.acces ?? "—").padEnd(7)} v${f.version.padEnd(4)} ${f.nom}${f.refus ? `  (écarté : ${f.refus})` : ""}`);
  process.exit(0);
}
if (commande !== "synchroniser") throw new Error("Attendu : npm run drive -- synchroniser [--reindexer] [--relire] | etat");

// Le faux Drive accepte un jeton de test ; le vrai, celui du compte de service
const jeton = process.env.DRIVE_ADRESSE ? async () => process.env.DRIVE_JETON ?? "jeton-de-test" : jetonDuCompteDeService();
const client = new ClientDrive({ jeton, ...(process.env.DRIVE_ADRESSE && { adresse: process.env.DRIVE_ADRESSE }) });
const debut = performance.now();
const bilan = await synchroniserTout({ client, config, etat, acces: accesParLesDroits(client, config), enregistrer: (e) => enregistrerEtat(e), relire: values.relire });
afficher(bilan);
console.log(`Synchronisé en ${((performance.now() - debut) / 1000).toFixed(1)} s`);

const change = bilan.ajoutes.length + bilan.modifies.length + bilan.retires.length > 0;
if (change && values.reindexer) {
  // La réindexation se fait dans le travailleur (chapitre 14, leçon 1), comme toute tâche lente
  const { pool } = await import("../db.ts");
  const { ajouter, creerFile } = await import("../taches/file.ts");
  await creerFile(pool);
  console.log(`Réindexation inscrite dans la file : tâche ${await ajouter(pool, "reindexer")}`);
  await pool.end();
} else if (change) {
  console.log("Le miroir a changé : npm run tache -- reindexer (ou relancez avec --reindexer)");
}

function afficher(b: Bilan) {
  const liste = (titre: string, elements: string[]) => {
    if (elements.length === 0) return;
    console.log(`${titre} (${elements.length}) :`);
    for (const e of elements) console.log(`  ${e}`);
  };
  liste("Ajoutés", b.ajoutes);
  liste("Modifiés", b.modifies);
  liste("Retirés", b.retires);
  liste("Écartés par leurs droits", b.refuses);
  liste("Formats non pris en charge", b.ignores);
  liste("Erreurs", b.erreurs);
  console.log(`Inchangés : ${b.inchanges}`);
}
