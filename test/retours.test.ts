// Tests des retours aux cas d'évaluation (chapitre 16, leçon 7) : une question ne se transmet que par celui qui l'a posée,
// attend une décision humaine, puis quitte la file ; le cas qu'elle devient passe le schéma du jeu de travail, et n'entre
// jamais dans le jeu caché. Dans une vraie base (PGlite). Lancement : npm test
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { JEU_CACHE } from "../src/eval/production.ts";
import { ajouterAuJeu, casDuCandidat, prochainIdentifiant } from "../src/eval/retours.ts";
import { aTrier, decider, proposer, proposerUneCorrection, purgerCandidats, retirer, type Candidat } from "../src/observabilite/candidats.ts";
import { creerObservations, enregistrer, retour, type Observation } from "../src/observabilite/observations.ts";

const CLE = Buffer.from("clé du journal de test");
const observation: Observation = {
  pseudonyme: "a1b2c3d4e5f60718",
  profil: "manager",
  question: "Combien de jours pour un déménagement ?",
  statut: "sans-source",
  duree_ms: 1200,
  tours: 1,
  usage: { entree: 900, enCache: 0, sortie: 20 },
  cout: null,
  modele: "ollama gemma4:e4b",
  citees: [],
  outils: ["chercher_documents"],
  etapes: [{ id: 1, parent: null, nom: "seuil", titre: "Seuil", debut_ms: 0, duree_ms: 0, statut: "ok", resume: "meilleur 0,41", details: { meilleur: 0.41, seuil: 0.4 } }],
};

async function baseDeTest(t: TestContext) {
  const base = await PGlite.create();
  t.after(() => base.close());
  await creerObservations(base);
  await creerObservations(base); // sans danger une seconde fois
  return base;
}

test("une question se transmet par celui qui l'a posée, attend une décision, puis quitte la file", async (t) => {
  const base = await baseDeTest(t);
  const id = await enregistrer(base, observation, CLE);
  assert.equal(await retour(base, id, observation.pseudonyme, -1, null), true);
  assert.equal(await proposer(base, id, "un-autre-pseudonyme", "Une question", null), false);
  assert.equal(await proposer(base, id, observation.pseudonyme, "Combien de jours pour un déménagement ?", null), true);
  assert.equal(await proposer(base, id, observation.pseudonyme, "Combien de jours de congé pour un déménagement ?", "aucune réponse"), true); // remplacée
  const [candidat] = await aTrier(base);
  assert.deepEqual({ ...candidat, jour: "" }, {
    id: candidat.id,
    jour: "",
    question: "Combien de jours de congé pour un déménagement ?",
    commentaire: "aucune réponse",
    origine: "interface",
    proposee: null,
    envoyee: null,
    profil: "manager",
    statut: "sans-source",
    citees: [],
    meilleur_score: candidat.meilleur_score,
  });
  assert.equal(candidat.meilleur_score?.toFixed(2), "0.41"); // un real : 0,41 à la précision près
  assert.deepEqual((await decider(base, candidat.id))?.question, candidat.question);
  assert.deepEqual(await aTrier(base), []);
  assert.equal(await decider(base, candidat.id), null);
});

// Retirer son accord est aussi simple que le donner (RGPD, article 7.3) : l'interface renvoie l'avis sans la question
test("un avis envoyé sans la case retire la question encore en attente, et seulement celle de ce salarié", async (t) => {
  const base = await baseDeTest(t);
  const id = await enregistrer(base, observation, CLE);
  await proposer(base, id, observation.pseudonyme, "Combien de jours pour un déménagement ?", "aucune réponse");
  assert.equal(await retirer(base, id, "un-autre-pseudonyme"), false);
  assert.equal((await aTrier(base)).length, 1);
  assert.equal(await retirer(base, id, observation.pseudonyme), true); // case décochée, ou pouce levé ensuite
  assert.deepEqual(await aTrier(base), []);
  assert.equal(await retirer(base, id, observation.pseudonyme), false); // plus rien à retirer
  // Un brouillon Gmail corrigé n'est pas passé par la case : l'avis du salarié ne le retire pas
  await proposerUneCorrection(base, { observation: id, question: "Combien de jours pour un déménagement ?", proposee: "Un jour.", envoyee: "Deux jours." });
  assert.equal(await retirer(base, id, observation.pseudonyme), false);
  assert.equal((await aTrier(base)).length, 1);
});

test("une question que personne ne trie part au bout de trois mois", async (t) => {
  const base = await baseDeTest(t);
  const id = await enregistrer(base, observation, CLE);
  await proposer(base, id, observation.pseudonyme, "Une question", null);
  assert.equal(await purgerCandidats(base), 0);
  await base.query("UPDATE candidats SET horodatage = now() - interval '93 days'");
  assert.equal(await purgerCandidats(base), 1);
});

const candidat: Candidat = { id: 4, jour: "2026-10-27", question: "Combien de jours de congé pour un déménagement ?", commentaire: "aucune réponse", origine: "interface", proposee: null, envoyee: null, profil: "manager", statut: "sans-source", citees: [], meilleur_score: 0.41 };

test("une question retenue devient un cas du jeu de travail, avec un salarié fictif du même profil", () => {
  const cas = casDuCandidat(candidat, { type: "hors-corpus", documents: [], par: "Erwan" }, [{ id: "Q01" }, { id: "U001" }, { id: "U007" }]);
  assert.deepEqual(cas, {
    id: "U008",
    question: candidat.question,
    type: "hors-corpus",
    categorie: "hors-corpus",
    profil: "manager",
    matricule: "K0035",
    date: "2026-10-27",
    documents: [],
    origine: "retour",
    note: "retour négatif du 2026-10-27 (Rhéa : sans-source) ; validé par Erwan",
  });
  // Sans --question, la question masquée suffit ; du salarié, le cas ne garde qu'elle, jamais son commentaire
  assert.doesNotMatch(JSON.stringify(cas), /aucune réponse/);
  assert.equal(prochainIdentifiant([{ id: "Q01" }]), "U001");
  // Une question couverte sans réponse de référence : refusée, avec le champ en cause
  assert.throws(() => casDuCandidat(candidat, { type: "un-passage", documents: ["POL-CA-01"], par: "Erwan" }, []), /reponse : une question couverte a une réponse de référence/);
});

test("le cas s'ajoute au jeu de travail, au même format ; jamais au jeu caché, jamais en double", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "rhea-retours-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, "travail.json");
  await writeFile(fichier, `${JSON.stringify([{ id: "Q01", question: "Combien de jours de télétravail ?" }], null, 2)}\n`);
  const cas = casDuCandidat(candidat, { type: "un-passage", reponse: "Un jour de congé (accord, article 3).", documents: ["POL-CA-01"], passages: { "POL-CA-01#6": 2 }, par: "Erwan" }, []);
  await ajouterAuJeu(cas, fichier);
  const lu = await readFile(fichier, "utf8");
  assert.deepEqual(JSON.parse(lu).map((q: { id: string }) => q.id), ["Q01", "U001"]);
  assert.equal(lu, `${JSON.stringify(JSON.parse(lu), null, 2)}\n`);
  await assert.rejects(ajouterAuJeu(cas, fichier), /U001 existe déjà/);
  await assert.rejects(ajouterAuJeu(cas, JEU_CACHE), /jeu caché/);
});

// Seconde origine : un brouillon Gmail que le service RH a corrigé avant de l'envoyer
test("un brouillon Gmail corrigé entre dans la file, avec ou sans observation, et devient un cas noté comme tel", async (t) => {
  const base = await baseDeTest(t);
  const id = await enregistrer(base, observation, CLE);
  const correction = { question: "Combien de jours pour un déménagement ?", proposee: "Bonjour, un jour [1].", envoyee: "Bonjour, deux jours selon l'accord d'entreprise." };
  const premier = await proposerUneCorrection(base, { observation: id, ...correction });
  assert.equal(await proposerUneCorrection(base, { observation: id, ...correction, envoyee: "Bonjour, deux jours." }), premier); // même fil : remplacée
  await proposerUneCorrection(base, { observation: null, ...correction });
  const [avec, sans] = await aTrier(base);
  assert.deepEqual([avec.origine, avec.profil, avec.envoyee, avec.statut], ["gmail", "manager", "Bonjour, deux jours.", "sans-source"]);
  assert.deepEqual([sans.origine, sans.profil, sans.statut], ["gmail", null, null]);
  const cas = casDuCandidat(sans, { type: "un-passage", reponse: "Deux jours.", documents: ["POL-CA-01"], par: "Erwan" }, []);
  assert.match(cas.note!, /^brouillon Gmail corrigé par le service RH le \d{4}-\d{2}-\d{2} ; validé par Erwan$/);
  assert.equal(cas.origine, "retour");
});
