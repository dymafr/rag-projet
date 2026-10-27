// Tests de la source Google Drive (chapitre 16), contre le faux Drive : les pages, les nouveaux essais, la synchronisation
// complète, sa reprise après une coupure, et le miroir que l'ingestion du chapitre 4 sait lire. Lancement : npm test
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { charger } from "../src/ingestion/chargeurs.ts";
import { attenteDrive, ClientDrive, ErreurDrive, type Permission } from "../src/sources/drive/api.ts";
import { lireConfigDrive, type ConfigDrive } from "../src/sources/drive/config.ts";
import { accesParLesDroits, niveauDesDroits } from "../src/sources/drive/droits.ts";
import type { EtatDrive } from "../src/sources/drive/etat.ts";
import { FauxDrive } from "../src/sources/drive/faux-drive.ts";
import { idDuDocument } from "../src/sources/drive/miroir.ts";
import { DOMAINE, GROUPES, scenarioKalyo } from "../src/sources/drive/scenario.ts";
import { synchroniserTout, type Synchronisation } from "../src/sources/drive/synchroniser.ts";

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
  const config: ConfigDrive = {
    dossier,
    types: { Politiques: "politique", Managers: "politique", RH: "politique", FAQ: "faq" },
    typeParDefaut: "intranet",
    sites: ["lyon", "nantes"],
    domaine: DOMAINE,
    groupes: { ...GROUPES },
  };
  const etat: EtatDrive = { dossier, jeton: null, dossiers: {}, fichiers: {} };
  return { client, config, etat, acces: accesParLesDroits(client, config), enregistrer: async () => {}, racine };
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
  assert.equal(bilan.ajoutes.length, 6); // cinq Google Docs et un PDF ; deux autres sont écartés par leurs droits (leçon 3)
  assert.equal(bilan.refuses.length, 2);
  assert.deepEqual(bilan.ignores, ["Suivi des arrivées : format non pris en charge (application/vnd.google-apps.spreadsheet)"]);
  assert.ok(s.etat.jeton, "le repère des changements est pris dès la première synchronisation");
  assert.equal((await readdir(s.racine!)).length, 7); // 5 .md, un .pdf et son .yaml

  // Un Google Doc : un Markdown avec ses métadonnées en en-tête, lu comme un fichier du corpus
  const [doc] = await charger(join(s.racine!, `${idDuDocument(ids.parrainage)}.md`));
  assert.equal(doc.id, idDuDocument(ids.parrainage));
  assert.equal(doc.titre, "Parrainage des nouveaux arrivants");
  assert.deepEqual([doc.metadonnees.type, doc.metadonnees.acces, doc.metadonnees.langue], ["politique", "tous", "fr"]);
  assert.match(doc.texte, /^# Parrainage des nouveaux arrivants\n\n## Le principe/);
  // Un PDF : téléchargé tel quel, son texte extrait par l'ingestion
  const [pdf] = await charger(join(s.racine!, `${idDuDocument(ids.livret)}.pdf`));
  assert.equal(pdf.titre, "Livret d'accueil");
  assert.match(pdf.texte, /badge et votre ordinateur/);
});

test("une seconde synchronisation ne relit que ce qui a changé, et retire ce qui a disparu", async (t) => {
  const { drive, ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  drive.modifier(ids.solidaire, "# Journée solidaire\n\nDeux journées par an désormais.");
  drive.supprimer(ids.faqArrivees);
  const avant = drive.requetes;
  const bilan = await synchroniserTout(s);
  assert.deepEqual(bilan.modifies, [`${idDuDocument(ids.solidaire)} Journée solidaire (tous)`]);
  assert.deepEqual(bilan.retires, [`${idDuDocument(ids.faqArrivees)} FAQ des nouveaux arrivants`]);
  assert.equal(bilan.inchanges, 7);
  assert.equal(drive.requetes - avant, 7); // les 5 dossiers listés, puis les droits et l'export d'un seul fichier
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
  assert.equal(bilan.ajoutes.length + bilan.refuses.length + bilan.ignores.length, 9 - 4);
  // 5 dossiers listés ; pour chacun des 5 autres fichiers, ses droits (sauf le tableur), puis son contenu s'il est retenu
  const restants = Object.values(s.etat.fichiers).slice(4);
  const droitsLus = restants.filter((f) => !f.refus?.startsWith("format")).length;
  assert.equal(drive.requetes - avant, 5 + droitsLus + restants.filter((f) => f.chemin).length);
});

test("l'identifiant d'un document Drive est stable et au format du corpus", () => {
  const id = idDuDocument("1AbC_dEf-123");
  assert.match(id, /^DRV-[0-9A-F]{10}$/);
  assert.equal(idDuDocument("1AbC_dEf-123"), id);
  assert.notEqual(idDuDocument("1AbC_dEf-124"), id);
});

// Leçon 3 : les droits
const annuaire = { domaine: DOMAINE, groupes: GROUPES };
const droit = (d: Partial<Permission>): Permission => ({ id: "p", type: "user", role: "reader", ...d });

test("les droits de Drive donnent le niveau le plus ouvert que Drive laisse lire à tous ses lecteurs dans Rhéa", () => {
  const groupe = (emailAddress: string) => droit({ type: "group", emailAddress });
  assert.deepEqual(niveauDesDroits([droit({ type: "domain", domain: DOMAINE })], annuaire), { niveau: "tous" });
  assert.deepEqual(niveauDesDroits([groupe(GROUPES.salarie)], annuaire), { niveau: "tous" });
  assert.deepEqual(niveauDesDroits([droit({ type: "anyone" })], annuaire), { niveau: "tous" });
  assert.deepEqual(niveauDesDroits([groupe(GROUPES.manager), groupe("RH@Kalyo.example")], annuaire), { niveau: "manager" });
  assert.deepEqual(niveauDesDroits([groupe(GROUPES.rh)], annuaire), { niveau: "rh" });
  // Les managers seuls : le niveau manager s'ouvrirait aussi au service RH, que Drive ne laisse pas lire
  assert.deepEqual(niveauDesDroits([groupe(GROUPES.manager)], annuaire), { refus: "lu dans Drive par manager seulement : aucun niveau de Rhéa ne correspond" });
  // Ce qui ne compte pas : une personne, un autre domaine, un groupe inconnu ou supprimé
  const autres = [
    droit({ emailAddress: `nadia.roux@${DOMAINE}`, role: "writer" }),
    droit({ type: "domain", domain: "ostrane.example" }),
    groupe(`projet-x@${DOMAINE}`),
    droit({ type: "group", emailAddress: GROUPES.salarie, deleted: true }),
  ];
  for (const autre of autres) assert.deepEqual(niveauDesDroits([autre], annuaire), { refus: "partagé avec aucun groupe de Kalyo" });
});

test("un compte gmail.com : pas de domaine, des Google Groupes ; le propriétaire et le compte de service ne comptent pas", async (t) => {
  const groupes = { salarie: "kalyo-test-salaries@googlegroups.com", manager: "kalyo-test-managers@googlegroups.com", rh: "kalyo-test-rh@googlegroups.com" };
  const sansDomaine = { groupes };
  // Le dossier de test, partagé avec le compte de service : deux personnes, aucune ne donne de profil
  const partage = [droit({ emailAddress: "dyma.erwan@gmail.com", role: "owner" }), droit({ emailAddress: "rhea-drive@projet.iam.gserviceaccount.com" })];
  assert.deepEqual(niveauDesDroits(partage, sansDomaine), { refus: "partagé avec aucun groupe de Kalyo" });
  assert.deepEqual(niveauDesDroits([...partage, droit({ type: "group", emailAddress: groupes.salarie })], sansDomaine), { niveau: "tous" });
  assert.deepEqual(niveauDesDroits([...partage, droit({ type: "group", emailAddress: groupes.manager }), droit({ type: "group", emailAddress: groupes.rh })], sansDomaine), { niveau: "manager" });
  assert.deepEqual(niveauDesDroits([droit({ type: "domain", domain: "gmail.com" })], sansDomaine), { refus: "partagé avec aucun groupe de Kalyo" });
  // DRIVE_CONFIG : la configuration du compte de test, sans domaine, se lit comme celle de Kalyo
  const dossier = await mkdtemp(join(tmpdir(), "rhea-config-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, "drive.local.json");
  await writeFile(fichier, JSON.stringify({ dossier: "1AbCdEfGhIjKlMnOp", types: {}, typeParDefaut: "intranet", sites: ["lyon"], groupes }));
  process.env.DRIVE_CONFIG = fichier;
  t.after(() => delete process.env.DRIVE_CONFIG);
  const lue = await lireConfigDrive();
  assert.equal(lue.domaine, undefined);
  assert.equal(lue.groupes.rh, groupes.rh);
});

test("la synchronisation donne à chaque document le niveau de ses droits, et écarte ceux qu'aucun niveau ne couvre", async (t) => {
  const { ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  const niveau = (id: string) => s.etat.fichiers[id].acces;
  assert.deepEqual([ids.parrainage, ids.solidaire, ids.livret, ids.faqArrivees].map(niveau), ["tous", "tous", "tous", "tous"]);
  assert.equal(niveau(ids.recadrage), "manager");
  assert.equal(niveau(ids.signalement), "rh");
  assert.deepEqual([s.etat.fichiers[ids.primes].chemin, s.etat.fichiers[ids.notes].chemin], [null, null]);
  assert.match(s.etat.fichiers[ids.primes].refus!, /manager seulement/);
  assert.match(s.etat.fichiers[ids.notes].refus!, /aucun groupe/);
});

test("un droit retiré dans Drive retire le document de Rhéa, un droit ajouté l'ouvre ; des droits illisibles, c'est un refus", async (t) => {
  const { drive, ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  drive.retirerDomaine(ids.parrainage);
  drive.partager(ids.signalement, { type: "group", role: "reader", emailAddress: GROUPES.manager });
  const bilan = await synchroniserTout(s);
  assert.deepEqual(bilan.refuses, ["Parrainage des nouveaux arrivants : partagé avec aucun groupe de Kalyo"]);
  assert.ok(!(await readdir(s.racine!)).includes(`${idDuDocument(ids.parrainage)}.md`));
  assert.deepEqual(bilan.modifies, [`${idDuDocument(ids.signalement)} Traiter un signalement : guide du service RH (manager)`]);
  const [doc] = await charger(join(s.racine!, `${idDuDocument(ids.signalement)}.md`));
  assert.equal(doc.metadonnees.acces, "manager");

  drive.droitsLisibles = false;
  drive.modifier(ids.faqArrivees, "# FAQ des nouveaux arrivants\n\nUne question de plus.");
  const illisible = await synchroniserTout(s);
  assert.deepEqual(illisible.refuses, ["FAQ des nouveaux arrivants : droits illisibles (insufficientFilePermissions)"]);
  assert.equal(s.etat.fichiers[ids.faqArrivees].chemin, null);
});

test("un document qui perd ses droits quitte le miroir et compte comme un retrait : la réindexation le retirera de l'index", async (t) => {
  const { drive, ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  drive.retirerDomaine(ids.parrainage); // plus aucun groupe de Kalyo : refusé, alors qu'il était dans le miroir
  const bilan = await synchroniserTout(s);
  assert.deepEqual(bilan.refuses, ["Parrainage des nouveaux arrivants : partagé avec aucun groupe de Kalyo"]);
  // Seul changement : un retrait. npm run drive le compte (ajoutés, modifiés, retirés) et annonce que le miroir a changé
  assert.deepEqual([bilan.ajoutes, bilan.modifies, bilan.retires], [[], [], [`${idDuDocument(ids.parrainage)} Parrainage des nouveaux arrivants`]]);
  assert.ok(!(await readdir(s.racine!)).includes(`${idDuDocument(ids.parrainage)}.md`));
  // Un fichier refusé qui n'était pas dans le miroir n'en sort pas : relu, il ne compte pas comme un retrait
  const relu = await synchroniserTout({ ...s, relire: true });
  assert.deepEqual(relu.retires, []);
  assert.equal(relu.refuses.length, 3);
});

test("un quota dépassé en lisant les droits n'est pas un refus : la synchronisation s'arrête et le document reste dans le miroir", async (t) => {
  const { drive, ids, client, attentes } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  const avant = structuredClone(s.etat.fichiers[ids.parrainage]);
  drive.modifier(ids.parrainage, "# Parrainage des nouveaux arrivants\n\nUn parrain dans chaque service.");
  drive.quotaDesDroits = true; // un quota par minute dépassé, plus longtemps que les nouveaux essais
  await assert.rejects(synchroniserTout(s), (e: ErreurDrive) => e.statut === 403 && e.raison === "userRateLimitExceeded");
  assert.equal(attentes.length, 5); // l'erreur passagère a été réessayée, puis elle remonte
  // Ni refus ni retrait : le document garde son état et sa copie, la réindexation ne le retirera pas de l'index
  assert.deepEqual(s.etat.fichiers[ids.parrainage], avant);
  assert.ok((await readdir(s.racine!)).includes(`${idDuDocument(ids.parrainage)}.md`));
  drive.quotaDesDroits = false; // le quota revenu, la synchronisation suivante relit le document
  const bilan = await synchroniserTout(s);
  assert.deepEqual([bilan.modifies, bilan.retires, bilan.refuses], [[`${idDuDocument(ids.parrainage)} Parrainage des nouveaux arrivants (tous)`], [], []]);
});

test("--relire relit même les fichiers inchangés : une nouvelle traduction des droits s'applique à tout le dossier", async (t) => {
  const { ids, client } = await fauxDrive(t);
  const s = await synchronisation(t, ids.racine, client);
  await synchroniserTout(s);
  s.config.groupes.manager = `encadrement@${DOMAINE}`; // le groupe des managers a changé d'adresse dans config/drive.json
  assert.equal((await synchroniserTout(s)).inchanges, 9); // sans relire : rien ne bouge
  const bilan = await synchroniserTout({ ...s, relire: true });
  // Le groupe managers@ ne compte plus : seul le service RH lit encore ce document, qui se referme sur lui
  assert.ok(bilan.modifies.includes(`${idDuDocument(ids.recadrage)} Conduire un entretien de recadrage (rh)`));
});
