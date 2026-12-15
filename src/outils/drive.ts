// Synchroniser le dossier Google Drive de Kalyo avec le corpus de Rhéa (chapitre 16). Le miroir s'écrit dans corpus/drive ;
// ensuite, l'ingestion, le découpage et l'indexation habituels (npm run tache -- reindexer, ou --reindexer ici)
// Lancement : npm run drive -- synchroniser [--reindexer]   tout le dossier (leçon 2) ; --relire : même les fichiers
//             inchangés (après avoir modifié config/drive.json, leçon 3)
//             npm run drive -- suivre [--reindexer]         seulement ce qui a changé depuis la dernière fois (leçon 4)
//             npm run drive -- surveiller --adresse https://…/drive/notifications   demander à Drive de prévenir Rhéa
//             npm run drive -- arreter                      fermer le canal de notifications
//             npm run drive -- etat                         ce que Rhéa sait du dossier
// Le vrai Drive : GOOGLE_APPLICATION_CREDENTIALS (le fichier de clé du compte de service) et DRIVE_DOSSIER.
// Le faux Drive des démonstrations (npm run drive:faux) : DRIVE_ADRESSE=http://127.0.0.1:4555
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ClientDrive } from "../sources/drive/api.ts";
import { lireConfigDrive } from "../sources/drive/config.ts";
import { accesParLesDroits } from "../sources/drive/droits.ts";
import { enregistrerEtat, lireEtat } from "../sources/drive/etat.ts";
import { jetonDuCompteDeService } from "../sources/drive/jeton.ts";
import { suivreLesChangements, synchroniserTout, type Bilan } from "../sources/drive/synchroniser.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { reindexer: { type: "boolean", default: false }, relire: { type: "boolean", default: false }, adresse: { type: "string" } },
});
const [commande] = positionals;
const config = await lireConfigDrive();
const etat = await lireEtat(config.dossier);

if (commande === "etat") {
  const fichiers = Object.values(etat.fichiers);
  console.log(`Dossier ${config.dossier} : ${Object.keys(etat.dossiers).length} dossier(s), ${fichiers.length} fichier(s) suivis, repère des changements ${etat.jeton ?? "aucun"}`);
  for (const f of fichiers) console.log(`  ${f.document}  ${(f.acces ?? "—").padEnd(7)} v${f.version.padEnd(4)} ${f.nom}${f.refus ? `  (écarté : ${f.refus})` : ""}`);
  if (etat.canal) console.log(`Notifications : canal ${etat.canal.id}, jusqu'au ${new Date(Number(etat.canal.expiration)).toLocaleString("fr-FR")}`);
  process.exit(0);
}
if (!["synchroniser", "suivre", "surveiller", "arreter"].includes(commande)) {
  throw new Error("Attendu : npm run drive -- synchroniser [--reindexer] [--relire] | suivre [--reindexer] | surveiller --adresse <url> | arreter | etat");
}

// Le faux Drive accepte un jeton de test ; le vrai, celui du compte de service
const jeton = process.env.DRIVE_ADRESSE ? async () => process.env.DRIVE_JETON ?? "jeton-de-test" : jetonDuCompteDeService();
const client = new ClientDrive({ jeton, ...(process.env.DRIVE_ADRESSE && { adresse: process.env.DRIVE_ADRESSE }) });

if (commande === "surveiller") {
  // Le secret du canal : Drive le renvoie avec chaque notification, et le serveur le compare au sien. En production, dans
  // un fichier (DRIVE_NOTIFICATIONS_SECRET_FILE), comme les clés (chapitre 15, leçon 5)
  const fichier = process.env.DRIVE_NOTIFICATIONS_SECRET_FILE;
  const secret = process.env.DRIVE_NOTIFICATIONS_SECRET ?? (fichier && readFileSync(fichier, "utf8").trim());
  if (!secret) throw new Error("DRIVE_NOTIFICATIONS_SECRET : le secret que le serveur attendra de Drive");
  if (!values.adresse?.startsWith("https://") && !process.env.DRIVE_ADRESSE) throw new Error("--adresse : une adresse HTTPS publique, celle de POST /drive/notifications");
  if (!etat.jeton) throw new Error("Aucun repère des changements : lancez d'abord npm run drive -- synchroniser");
  if (etat.canal) await client.arreterLaSurveillance(etat.canal).catch(() => {}); // l'ancien canal, s'il en reste un
  etat.canal = await client.surveiller(etat.jeton, { id: randomUUID(), adresse: values.adresse!, secret });
  await enregistrerEtat(etat);
  console.log(`Drive préviendra ${values.adresse} jusqu'au ${new Date(Number(etat.canal.expiration)).toLocaleString("fr-FR")} : relancez cette commande avant`);
  process.exit(0);
}
if (commande === "arreter") {
  if (!etat.canal) throw new Error("Aucun canal de notifications ouvert");
  await client.arreterLaSurveillance(etat.canal);
  delete etat.canal;
  await enregistrerEtat(etat);
  console.log("Canal de notifications fermé : Rhéa suit Drive au rythme du travailleur");
  process.exit(0);
}

const debut = performance.now();
const synchronisation = { client, config, etat, acces: accesParLesDroits(client, config), enregistrer: enregistrerEtat, relire: values.relire };
const bilan = commande === "suivre" ? await suivreLesChangements(synchronisation) : await synchroniserTout(synchronisation);
afficher(bilan);
const duree = ((performance.now() - debut) / 1000).toFixed(1);
// Leçon 6 : le passage, pour l'état des synchronisations dans l'interface
etat.dernier = {
  type: commande === "suivre" ? "suivre" : "synchroniser",
  quand: new Date().toISOString(),
  duree_ms: Math.round(performance.now() - debut),
  ...Object.fromEntries((["ajoutes", "modifies", "retires", "refuses", "erreurs"] as const).map((k) => [k, bilan[k].length])),
} as NonNullable<typeof etat.dernier>;
await enregistrerEtat(etat);

const change = bilan.ajoutes.length + bilan.modifies.length + bilan.retires.length > 0;
if (change && values.reindexer) {
  // La réindexation se fait dans le travailleur (chapitre 14, leçon 1), comme toute tâche lente ; une seule en attente
  const { pool } = await import("../db.ts");
  const { creerFile, prevoir } = await import("../taches/file.ts");
  await creerFile(pool);
  console.log(`Réindexation prévue dans la file : tâche ${await prevoir(pool, "reindexer")}`);
  await pool.end();
} else if (change) {
  console.log("Le miroir a changé : npm run tache -- reindexer (ou relancez avec --reindexer)");
}
// En dernier, le résumé : c'est la ligne que le travailleur garde de chaque étape
const { ajoutes, modifies, retires } = bilan;
console.log(`${commande === "suivre" ? "Changements suivis" : "Synchronisé"} en ${duree} s : ${ajoutes.length} ajouté(s), ${modifies.length} modifié(s), ${retires.length} retiré(s)`);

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
