// Tests de la source Google Drive (chapitre 16), contre le faux Drive : les pages, les nouveaux essais, la synchronisation
// complète, sa reprise après une coupure, et le miroir que l'ingestion du chapitre 4 sait lire. Lancement : npm test
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { charger } from "../src/ingestion/chargeurs.ts";
import { attenteDrive, ClientDrive, ErreurDrive } from "../src/sources/drive/api.ts";
import type { ConfigDrive } from "../src/sources/drive/config.ts";
import type { EtatDrive } from "../src/sources/drive/etat.ts";
import { FauxDrive } from "../src/sources/drive/faux-drive.ts";
import { idDuDocument } from "../src/sources/drive/miroir.ts";
import { scenarioKalyo } from "../src/sources/drive/scenario.ts";
import { accesProvisoire, synchroniserTout, type Synchronisation } from "../src/sources/drive/synchroniser.ts";

async function fauxDrive(t: TestContext) {
  const drive = new FauxDrive();
  const ids = scenarioKalyo(drive);
  await drive.demarrer();
  t.after(() => drive.arreter());
  const attentes: number[] = [];
  const client = new ClientDrive({ jeton: async () => drive.jeton, adresse: drive.adresse, attendre: async (ms) => void attentes.push(ms) });
  return { drive, ids, client, attentes };
}

async function synchronisation(t: TestContext, dossier: string, client: ClientDrive): Promise<Synchronisation> {
  const racine = await mkdtemp(join(tmpdir(), "rhea-drive-"));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const config: ConfigDrive = { dossier, types: { Politiques: "politique", Managers: "politique", RH: "politique", FAQ: "faq" }, typeParDefaut: "intranet", sites: ["lyon", "nantes"] };
  const etat: EtatDrive = { dossier, jeton: null, dossiers: {}, fichiers: {} };
  return { client, config, etat, acces: accesProvisoire, enregistrer: async () => {}, racine };
}

test("le contenu d'un dossier se lit page après page", async (t) => {
  const { drive, ids, client } = await fauxDrive(t);
  drive.taillePage = 2;
  const noms = [];
  for await (const f of client.contenuDu(ids.politiques)) noms.push(f.name);
  assert.deepEqual(noms, ["Parrainage des nouveaux arrivants", "Journée solidaire", "Livret d'accueil.pdf"]);
});

test("une erreur passagère se réessaie après une attente qui double ; une erreur durable remonte tout de suite", async (t) => {
  const { drive, ids, client, attentes } = await fauxDrive(t);
  drive.pannes = 2; // deux 429 de suite
  assert.equal((await client.fichier(ids.parrainage)).name, "Parrainage des nouveaux arrivants");
  assert.equal(attentes.length, 2);
  assert.ok(attentes[0] >= 1000 && attentes[0] < 2000 && attentes[1] >= 2000 && attentes[1] < 3000);
  await assert.rejects(client.fichier("inexistant"), (e: ErreurDrive) => e.statut === 404 && e.raison === "notFound");
  assert.equal(attentes.length, 2); // pas de nouvel essai pour un 404
  const sansJeton = new ClientDrive({ jeton: async () => "mauvais", adresse: drive.adresse });
  await assert.rejects(sansJeton.fichier(ids.parrainage), (e: ErreurDrive) => e.statut === 401);
});

test("l'attente avant un nouvel essai : 2^n secondes, plus jusqu'à une seconde au hasard, au plus 32 secondes", () => {
  assert.deepEqual([0, 1, 2, 3].map((n) => attenteDrive(n, 0)), [1000, 2000, 4000, 8000]);
  assert.equal(attenteDrive(2, 0.5), 4500);
  assert.equal(attenteDrive(10, 0.99), 32_000);
});

test("la synchronisation complète écrit un miroir que l'ingestion lit, et laisse de côté ce qu'elle ne sait pas lire", async (t) => {
  const { ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  const bilan = await synchroniserTout(s);
  assert.equal(bilan.ajoutes.length, 8); // sept Google Docs et un PDF
  assert.deepEqual(bilan.ignores, ["Suivi des arrivées : format non pris en charge (application/vnd.google-apps.spreadsheet)"]);
  assert.ok(s.etat.jeton, "le repère des changements est pris dès la première synchronisation");
  assert.equal((await readdir(s.racine!)).length, 9); // 7 .md, un .pdf et son .yaml

  // Un Google Doc : un Markdown avec ses métadonnées en en-tête, lu comme un fichier du corpus
  const [doc] = await charger(join(s.racine!, `${idDuDocument(ids.parrainage)}.md`));
  assert.equal(doc.id, idDuDocument(ids.parrainage));
  assert.equal(doc.titre, "Parrainage des nouveaux arrivants");
  assert.deepEqual([doc.metadonnees.type, doc.metadonnees.acces, doc.metadonnees.langue], ["politique", "rh", "fr"]); // rh : en attendant les droits
  assert.match(doc.texte, /^# Parrainage des nouveaux arrivants\n\n## Le principe/);
  // Un PDF : téléchargé tel quel, son texte extrait par l'ingestion
  const [pdf] = await charger(join(s.racine!, `${idDuDocument(ids.livret)}.pdf`));
  assert.equal(pdf.titre, "Livret d'accueil");
  assert.match(pdf.texte, /badge et votre ordinateur/);
  // À la racine, pas de sous-dossier : le type par défaut
  const [notes] = await charger(join(s.racine!, `${idDuDocument(ids.notes)}.md`));
  assert.equal(notes.metadonnees.type, "intranet");
});

test("une seconde synchronisation ne relit que ce qui a changé, et retire ce qui a disparu", async (t) => {
  const { drive, ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  drive.modifier(ids.solidaire, "# Journée solidaire\n\nDeux journées par an désormais.");
  drive.supprimer(ids.faqArrivees);
  const avant = drive.requetes;
  const bilan = await synchroniserTout(s);
  assert.deepEqual(bilan.modifies, [`${idDuDocument(ids.solidaire)} Journée solidaire (rh)`]);
  assert.deepEqual(bilan.retires, [`${idDuDocument(ids.faqArrivees)} FAQ des nouveaux arrivants`]);
  assert.equal(bilan.inchanges, 7);
  assert.equal(drive.requetes - avant, 6); // les 5 dossiers listés, et un seul export
  assert.ok(!(await readdir(s.racine!)).includes(`${idDuDocument(ids.faqArrivees)}.md`));
});

test("une synchronisation coupée reprend où elle s'était arrêtée, sans rien relire", async (t) => {
  const { drive, ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  let fichiers = 0;
  s.enregistrer = async () => {
    if (++fichiers === 4) throw new Error("coupure");
  };
  await assert.rejects(synchroniserTout(s), /coupure/);
  const deja = Object.keys(s.etat.fichiers).length;
  assert.equal(deja, 4);
  s.enregistrer = async () => {};
  const avant = drive.requetes;
  const bilan = await synchroniserTout(s);
  assert.equal(bilan.inchanges, 4);
  assert.equal(bilan.ajoutes.length + bilan.ignores.length, 9 - 4);
  // 5 dossiers listés ; 4 fichiers à lire (le tableur ne se lit pas) ; un PDF et des Docs, un appel chacun
  assert.equal(drive.requetes - avant, 5 + 4);
});

test("l'identifiant d'un document Drive est stable et au format du corpus", () => {
  const id = idDuDocument("1AbC_dEf-123");
  assert.match(id, /^DRV-[0-9A-F]{10}$/);
  assert.equal(idDuDocument("1AbC_dEf-123"), id);
  assert.notEqual(idDuDocument("1AbC_dEf-124"), id);
});
