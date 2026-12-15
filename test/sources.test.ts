// Tests de l'état des sources (chapitre 16, leçon 6) : le dossier Drive vu par profil, la fraîcheur, les fichiers écartés
// pour le seul service RH, la boîte RH, et les tâches planifiées du travailleur. Lancement : npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { lecteurDesSources } from "../src/api/sources.ts";
import type { EtatDrive } from "../src/sources/drive/etat.ts";
import type { EtatGmail } from "../src/sources/gmail/etat.ts";
import { ajouter, creerFile, echouer, prendre, prevoir, terminer } from "../src/taches/file.ts";

const DRIVE: EtatDrive = {
  dossier: "1Racine",
  jeton: "42",
  dossiers: {},
  fichiers: {
    "1Tous": { document: "DRV-A", nom: "Parrainage", mimeType: "application/vnd.google-apps.document", version: "3", dossier: "1Racine", chemin: "corpus/drive/DRV-A.md", acces: "tous", modifie: "2026-12-14T09:00:00Z", lu: "2026-12-15T08:00:00Z" },
    "1Rh": { document: "DRV-B", nom: "Signalements", mimeType: "application/vnd.google-apps.document", version: "1", dossier: "1Racine", chemin: "corpus/drive/DRV-B.md", acces: "rh", modifie: "2026-12-10T09:00:00Z", lu: "2026-12-15T08:00:00Z" },
    "1Non": { document: "DRV-C", nom: "Primes 2027 (brouillon)", mimeType: "application/pdf", version: "1", dossier: "1Racine", chemin: null, acces: null, refus: "lu dans Drive par manager seulement" },
  },
  dernier: { type: "suivre", quand: "2026-12-15T08:00:00Z", duree_ms: 900, ajoutes: 1, modifies: 0, retires: 0, refuses: 1, erreurs: 0 },
};
const GMAIL: EtatGmail = {
  boite: "rh@kalyo.example",
  fils: {
    f1: { historyId: "1", message: "m1", etat: "brouillon", le: "2026-12-15T09:00:00Z", sujet: "Télétravail", matricule: "K0101", question: "Combien ?", brouillon: { id: "r1", texte: "Bonjour", sources: [] } },
    f2: { historyId: "2", message: "m2", etat: "a-la-main", le: "2026-12-15T10:00:00Z", sujet: "Salaires", raison: "expéditeur inconnu de l'annuaire" },
  },
  dernier: { quand: "2026-12-15T10:00:00Z", duree_ms: 3000, brouillons: 1, aLaMain: 1, reportes: 0, erreurs: 0 },
};

test("les sources : chaque profil ne voit que ses fichiers, le service RH voit aussi les écartés ; liens, fraîcheur et tâches", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "rhea-sources-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichiers = { drive: join(dossier, "drive.json"), gmail: join(dossier, "gmail.json") };
  const base = await PGlite.create();
  t.after(() => base.close());
  const lecteur = lecteurDesSources(base, fichiers);

  // Rien de branché : ni Drive ni Gmail, aucune tâche
  assert.deepEqual(await lecteur.sources("salarie"), { drive: null, gmail: null, taches: [] });

  await writeFile(fichiers.drive, JSON.stringify(DRIVE));
  await writeFile(fichiers.gmail, JSON.stringify(GMAIL));
  await creerFile(base);
  await prevoir(base, "drive", 300);
  const echec = await ajouter(base, "gmail", {}, 1);
  await echouer(base, { id: (await prendre(base))!.id, essais: 1, max_essais: 1 }, "Gmail 401 authError");
  assert.ok(echec > 0);

  const salarie = await lecteur.sources("salarie");
  assert.deepEqual(salarie.drive!.fichiers.map((f) => f.document), ["DRV-A"]);
  assert.equal(salarie.drive!.fichiers[0].lien, "https://docs.google.com/document/d/1Tous/edit");
  assert.equal(salarie.drive!.fichiers[0].modifie, "2026-12-14T09:00:00Z");
  assert.equal(salarie.drive!.ecartes, 1);
  assert.equal(salarie.drive!.repere, true);
  assert.deepEqual(salarie.gmail, { boite: "rh@kalyo.example", dernier: GMAIL.dernier, brouillons: 1, aLaMain: 1, repondus: 0 });
  const rh = await lecteur.sources("rh");
  assert.deepEqual(rh.drive!.fichiers.map((f) => [f.document, f.acces]), [["DRV-A", "tous"], ["DRV-B", "rh"], ["DRV-C", null]]);
  assert.equal(rh.drive!.fichiers[2].lien, "https://drive.google.com/file/d/1Non/view");

  const taches = Object.fromEntries(rh.taches.map((tache) => [tache.type, tache]));
  assert.ok(taches.drive.prochaine && taches.drive.derniere === null);
  assert.equal(taches.gmail.echecs, 1);
  assert.equal(taches.gmail.erreur, "Gmail 401 authError");
  const id = await prevoir(base, "drive");
  await terminer(base, (await prendre(base))!.id);
  assert.ok(id > 0);
  assert.ok((await lecteur.sources("rh")).taches.find((tache) => tache.type === "drive")!.derniere);

  // La boîte RH : les fils, les plus récents d'abord
  assert.deepEqual((await lecteur.brouillons()).map((b) => [b.fil, b.etat]), [["f2", "a-la-main"], ["f1", "brouillon"]]);
});
