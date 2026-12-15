// Tests de Rhéa dans la boîte du service RH (chapitre 16, leçon 5), contre le faux Gmail : lire un courriel, écrire une
// réponse qui entre dans son fil, préparer les brouillons (annuaire, refus par défaut, sources et liens Drive, libellés,
// questions de suite), et ne jamais rien envoyer. Le client du serveur de Rhéa, contre un faux serveur. Lancement : npm test
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { OAuth2Client } from "google-auth-library";
import { ErreurDeRhea, rheaParHttp, type Reponse, type Rhea } from "../src/api/client.ts";
import { ADRESSES, associerAdresse, matriculeDeLAdresse } from "../src/rh/adresses.ts";
import { liensDrive } from "../src/sources/drive/liens.ts";
import { ClientDrive } from "../src/sources/drive/api.ts";
import { ClientGmail, ErreurGmail } from "../src/sources/gmail/api.ts";
import { EXEMPLES, insererLesExemples, retirerLesExemples } from "../src/sources/gmail/exemples.ts";
import type { ConfigGmail } from "../src/sources/gmail/config.ts";
import { enRaw, lireRaw, questionDu, reponseA, sansCitation, texteDu } from "../src/sources/gmail/courriel.ts";
import type { EtatGmail } from "../src/sources/gmail/etat.ts";
import { FauxGmail, scenarioBoiteRH } from "../src/sources/gmail/faux-gmail.ts";
import { adresseDAutorisation, PORTEES } from "../src/sources/gmail/jeton.ts";
import { numeroter, preparerLesBrouillons, rediger, type Preparation } from "../src/sources/gmail/preparer.ts";

const CONFIG: ConfigGmail = { libelle: "RH", traite: "RH/Brouillon prêt", aLaMain: "RH/À traiter", signature: "Le service RH de Kalyo", parPassage: 20 };
const ANNUAIRE: Record<string, { matricule: string; prenom: string }> = {
  "morgane.moreau@kalyo.example": { matricule: "K0101", prenom: "Morgane" },
  "eric.leblanc@kalyo.example": { matricule: "K0150", prenom: "Éric" },
  "adele.lucas@kalyo.example": { matricule: "K0042", prenom: "Adèle" },
};

// Une fausse Rhéa : une réponse par question, et la trace de ce qu'on lui a demandé
function fausseRhea(reponses: (question: string) => Reponse) {
  const posees: { matricule: string; question: string; historique: unknown[] }[] = [];
  const accords: [string, string, boolean][] = [];
  const rhea: Rhea = {
    poser: async (matricule, question, historique, confirmer) => {
      posees.push({ matricule, question, historique });
      if (question.includes("demande")) confirmer("c-1", "ouvrir une demande dans l'espace RH");
      return reponses(question);
    },
    confirmer: async (matricule, id, accord) => (accords.push([matricule, id, accord]), true),
    noter: async () => true,
  };
  return { rhea, posees, accords };
}

const REPONSES = (question: string): Reponse => {
  if (question.includes("télétravail")) return { texte: "Trois jours par semaine [POL-TT-02#3], avec un jour commun à l'équipe [POL-TT-02#4] [FAQ-RH#2].", sources: [{ id: "POL-TT-02#3", document: "POL-TT-02", titre: "Avenant n° 2 à l'accord télétravail > Article 4" }, { id: "POL-TT-02#4", document: "POL-TT-02", titre: "Avenant n° 2 à l'accord télétravail > Article 5" }, { id: "FAQ-RH#2", document: "FAQ-RH", titre: "FAQ RH > Télétravail" }], observation: "obs-1", degradee: false };
  if (question.includes("parrainage")) return { texte: "Un parrain est désigné pour trois mois [DRV-0A1B2C3D4E#1].", sources: [{ id: "DRV-0A1B2C3D4E#1", document: "DRV-0A1B2C3D4E", titre: "Parrainage des nouveaux arrivants > Le principe" }], observation: "obs-2", degradee: false };
  return { texte: "Je ne trouve pas cette information dans la documentation RH.", sources: [], observation: "obs-3", degradee: false };
};

async function boite(t: TestContext) {
  const gmail = new FauxGmail();
  const ids = scenarioBoiteRH(gmail);
  await gmail.demarrer();
  t.after(() => gmail.arreter());
  const client = new ClientGmail({ jeton: async () => gmail.jeton, adresse: gmail.adresse, attendre: async () => {} });
  return { gmail, ids, client };
}

function preparation(client: ClientGmail, rhea: Rhea, etat: EtatGmail = { boite: null, fils: {} }): Preparation {
  return {
    client,
    config: CONFIG,
    etat,
    rhea,
    annuaire: async (email) => ANNUAIRE[email] ?? null,
    lien: (document) => (document.startsWith("DRV-") ? `https://docs.google.com/document/d/1Abc/edit` : null),
    enregistrer: async () => {},
  };
}

test("un courriel : son texte sans la citation du précédent, et la question posée à Rhéa", () => {
  const texte = "Et pour un repas seul ?\n\nMerci\n\nLe lun. 14 déc. 2026 à 10:02, Service RH <rh@kalyo.example> a écrit :\n> Bonjour,\n> 35 € ailleurs qu'à Paris.";
  assert.equal(sansCitation(texte), "Et pour un repas seul ?\n\nMerci");
  assert.equal(sansCitation("Oui\n> cité\nmerci"), "Oui\nmerci");
  const message = { id: "m", threadId: "f", payload: { mimeType: "multipart/alternative", headers: [{ name: "Subject", value: "Re: Repas client" }], parts: [
    { mimeType: "text/html", body: { size: 1, data: Buffer.from("<p>HTML</p>").toString("base64url") } },
    { mimeType: "text/plain", body: { size: 1, data: Buffer.from(texte).toString("base64url") } },
  ] } };
  assert.equal(texteDu(message), texte); // la partie texte, pas le HTML
  assert.equal(questionDu(message), "Repas client\n\nEt pour un repas seul ?\n\nMerci");
  assert.equal(questionDu(message, 20).length, 20);
});

test("une réponse entre dans le fil : même sujet, In-Reply-To et References, texte en UTF-8", () => {
  const message = { id: "m", threadId: "f", payload: { mimeType: "text/plain", headers: [
    { name: "From", value: "Éric Leblanc <eric.leblanc@kalyo.example>" },
    { name: "Subject", value: "Repas avec un client à Paris" },
    { name: "Message-ID", value: "<b@kalyo.example>" },
    { name: "References", value: "<a@kalyo.example>" },
  ] } };
  const { entetes, texte } = lireRaw(enRaw(reponseA(message, "Bonjour Éric,\n\n45 € par personne à Paris [1].")));
  assert.equal(entetes.to, "Éric Leblanc <eric.leblanc@kalyo.example>");
  assert.equal(entetes.subject, "Re: Repas avec un client à Paris");
  assert.equal(entetes["in-reply-to"], "<b@kalyo.example>");
  assert.equal(entetes.references, "<a@kalyo.example> <b@kalyo.example>");
  assert.equal(texte, "Bonjour Éric,\n\n45 € par personne à Paris [1].");
});

test("le brouillon n'a qu'une salutation, même quand le LLM en écrit une", () => {
  const brouillon = rediger("Morgane", "Bonjour Morgane,\n\nTrois jours par semaine [1].", [], "Le service RH de Kalyo");
  assert.equal(brouillon.match(/Bonjour/g)?.length, 1);
  assert.ok(brouillon.startsWith("Bonjour Morgane,\n\nTrois jours par semaine [1]."));
  assert.ok(rediger("Morgane", "Bonjour, une phrase sur la même ligne.", [], "RH").includes("Bonjour, une phrase sur la même ligne.")); // pas une salutation seule
});

test("les citations deviennent des numéros, une source par document, avec le lien Drive quand il y en a un", () => {
  const { texte, sources } = numeroter(REPONSES("télétravail").texte, REPONSES("télétravail").sources, () => null);
  assert.equal(texte, "Trois jours par semaine [1], avec un jour commun à l'équipe [1] [2].");
  assert.deepEqual(sources.map((s) => [s.numero, s.document]), [[1, "POL-TT-02"], [2, "FAQ-RH"]]);
  const drive = numeroter(REPONSES("parrainage").texte, REPONSES("parrainage").sources, (d) => `https://drive/${d}`);
  assert.equal(drive.sources[0].lien, "https://drive/DRV-0A1B2C3D4E");
  const corps = rediger("Adèle", drive.texte, drive.sources, "Le service RH de Kalyo");
  assert.match(corps, /^Bonjour Adèle,\n\nUn parrain est désigné pour trois mois \[1\]\.\n\nSources :\n\[1\] Parrainage des nouveaux arrivants > Le principe \(DRV-0A1B2C3D4E\)\n    https:\/\/drive\/DRV-0A1B2C3D4E\n\nBien cordialement,\nLe service RH de Kalyo/);
});

test("Rhéa prépare un brouillon dans chaque fil d'un salarié connu, refuse l'inconnu, et n'envoie jamais rien", async (t) => {
  const { gmail, ids, client } = await boite(t);
  const { rhea, posees } = fausseRhea(REPONSES);
  const p = preparation(client, rhea);
  const bilan = await preparerLesBrouillons(p);
  // Trois salariés connus : trois questions à Rhéa, avec leur matricule ; l'inconnu et le courriel hors libellé, aucune
  assert.deepEqual(posees.map((q) => q.matricule).sort(), ["K0042", "K0101", "K0150"]);
  assert.equal(bilan.brouillons.length, 2);
  assert.deepEqual(bilan.aLaMain.map((l) => l.split(" : ")[1]).sort(), ["expéditeur inconnu de l'annuaire", "pas de réponse sourcée"]);
  assert.equal(p.etat.boite, "rh@kalyo.example");
  assert.equal(p.etat.fils[ids.inconnu.fil].etat, "a-la-main");
  assert.equal(p.etat.fils[ids.repas.fil].raison, "pas de réponse sourcée dans la documentation");
  assert.equal(p.etat.fils[ids.perso.fil], undefined);

  const fils = gmail.liste();
  const fil = (id: string) => fils.find((f) => f.id === id)!;
  // Le brouillon est dans le fil de la question, porte le libellé, cite ses sources et le lien Drive
  const parrainage = fil(ids.parrainage.fil);
  assert.equal(parrainage.brouillons.length, 1);
  const brouillon = parrainage.messages.at(-1)!;
  assert.ok(brouillon.libelles.includes("DRAFT"));
  assert.equal(brouillon.sujet, "Re: Parrainage d'une nouvelle collègue");
  assert.match(brouillon.texte, /^Bonjour Adèle,/);
  assert.match(brouillon.texte, /https:\/\/docs\.google\.com\/document\/d\/1Abc\/edit/);
  assert.ok(parrainage.messages[0].libelles.includes("RH/Brouillon prêt"));
  assert.ok(fil(ids.inconnu.fil).messages[0].libelles.includes("RH/À traiter"));
  assert.equal(fil(ids.inconnu.fil).brouillons.length, 0);
  assert.equal(p.etat.fils[ids.teletravail.fil].brouillon?.observation, "obs-1");
  assert.equal(gmail.envoisRefuses, 0);
  assert.equal(Object.getOwnPropertyNames(ClientGmail.prototype).some((m) => /envo|send/i.test(m)), false); // pas d'appel d'envoi

  // Un second passage : rien n'a changé, rien n'est relu (la liste des fils, pas leurs messages), aucune question
  const avant = posees.length;
  await preparerLesBrouillons(p); // il relit une fois les fils que nos brouillons et libellés ont touchés
  const requetes = gmail.requetes;
  const second = await preparerLesBrouillons(p);
  assert.equal(posees.length, avant);
  assert.equal(second.inchanges, 4);
  assert.ok(gmail.requetes - requetes <= 5, `${gmail.requetes - requetes} requêtes`);
});

test("une question de suite reçoit un nouveau brouillon, avec l'historique du fil ; un brouillon envoyé, c'est répondu", async (t) => {
  const { gmail, ids, client } = await boite(t);
  const { rhea, posees } = fausseRhea(REPONSES);
  const p = preparation(client, rhea);
  await preparerLesBrouillons(p);
  const [brouillon] = gmail.liste().find((f) => f.id === ids.teletravail.fil)!.brouillons;
  gmail.envoyerBrouillon(brouillon); // l'humain relit et envoie
  const envoye = await preparerLesBrouillons(p);
  assert.deepEqual(envoye.repondus, [`${ids.teletravail.fil} Re: Jours de télétravail`]);
  assert.equal(p.etat.fils[ids.teletravail.fil].etat, "repondu");

  gmail.recevoir({ de: "Morgane Moreau <morgane.moreau@kalyo.example>", sujet: "Re: Jours de télétravail", texte: "Et le télétravail depuis l'étranger ?\n\nLe lun. a écrit :\n> Bonjour", fil: ids.teletravail.fil });
  const suite = await preparerLesBrouillons(p);
  assert.equal(suite.brouillons.length, 1);
  const derniere = posees.at(-1)!;
  assert.equal(derniere.question, "Jours de télétravail\n\nEt le télétravail depuis l'étranger ?");
  assert.equal(derniere.historique.length, 1); // la première question et la réponse envoyée
  assert.equal(gmail.envoisRefuses, 0);
});

// Leçon 7 : un brouillon corrigé avant l'envoi devient une question candidate ; envoyé tel quel, rien
test("un brouillon que le service RH corrige avant de l'envoyer est proposé comme cas d'évaluation ; envoyé tel quel, non", async (t) => {
  const { gmail, ids, client } = await boite(t);
  const { rhea } = fausseRhea(REPONSES);
  const corrections: { observation: string | null; question: string; proposee: string; envoyee: string }[] = [];
  const p = { ...preparation(client, rhea), corrige: async (c: (typeof corrections)[number]) => void corrections.push(c) };
  await preparerLesBrouillons(p);
  const fils = gmail.liste();
  const [teletravail] = fils.find((f) => f.id === ids.teletravail.fil)!.brouillons;
  const [parrainage] = fils.find((f) => f.id === ids.parrainage.fil)!.brouillons;
  gmail.envoyerBrouillon(teletravail); // tel quel
  gmail.envoyerBrouillon(parrainage, "Bonjour Adèle,\n\nVotre parrain vous est désigné le premier jour, pour six mois.\n\nLe service RH de Kalyo");
  const bilan = await preparerLesBrouillons(p);
  assert.equal(bilan.repondus.length, 2);
  assert.deepEqual(bilan.corriges, [`${ids.parrainage.fil} Re: Parrainage d'une nouvelle collègue`]);
  assert.equal(corrections.length, 1);
  assert.deepEqual([corrections[0].observation, corrections[0].question], ["obs-2", p.etat.fils[ids.parrainage.fil].question]);
  assert.match(corrections[0].proposee, /trois mois \[1\]/);
  assert.match(corrections[0].envoyee, /pour six mois/);
  assert.equal(p.etat.fils[ids.parrainage.fil].corrige, true);
  assert.equal((await preparerLesBrouillons(p)).corriges.length, 0); // une seule fois
  assert.equal(gmail.envoisRefuses, 0);
});

test("sans LLM (mode dégradé), pas de brouillon : le fil est repris au passage suivant ; une action est refusée", async (t) => {
  const { gmail, ids, client } = await boite(t);
  let panne = true;
  const { rhea, accords } = fausseRhea((q) => (panne ? { texte: "Je ne peux pas rédiger de réponse pour le moment.", sources: [{ id: "A#1", document: "A", titre: "A" }], degradee: true } : REPONSES(q)));
  const p = preparation(client, rhea);
  const bilan = await preparerLesBrouillons(p);
  assert.equal(bilan.brouillons.length, 0);
  assert.equal(bilan.reportes.length, 3);
  assert.equal(p.etat.fils[ids.teletravail.fil], undefined);
  panne = false;
  assert.equal((await preparerLesBrouillons(p)).brouillons.length, 2);

  gmail.recevoir({ de: "Adèle Lucas <adele.lucas@kalyo.example>", sujet: "Une demande de télétravail exceptionnel", texte: "Pouvez-vous ouvrir une demande pour moi ?" });
  await preparerLesBrouillons(p);
  assert.deepEqual(accords, [["K0042", "c-1", false]]); // personne ne peut donner son accord depuis un courriel
});

test("au plus parPassage questions par passage ; une panne passagère se réessaie", async (t) => {
  const { gmail, client } = await boite(t);
  const { rhea, posees } = fausseRhea(REPONSES);
  const p = { ...preparation(client, rhea), config: { ...CONFIG, parPassage: 1 } };
  gmail.pannes = 2;
  const bilan = await preparerLesBrouillons(p);
  assert.equal(posees.length, 1);
  assert.equal(bilan.reportes.length, 2);
  await preparerLesBrouillons(p);
  assert.equal(posees.length, 2);
});

test("l'annuaire : une adresse mène à un matricule ; une adresse de test s'ajoute, et remplace l'ancienne", async (t) => {
  const base = await PGlite.create();
  t.after(() => base.close());
  await base.exec(await readFile("corpus/soldes/soldes.sql", "utf8"));
  await base.exec(await readFile(ADRESSES, "utf8"));
  await base.exec(await readFile(ADRESSES, "utf8")); // sans danger une seconde fois
  assert.equal(await matriculeDeLAdresse(base, " Morgane.Moreau@kalyo.example"), "K0101");
  assert.equal(await matriculeDeLAdresse(base, "camille.durand@example.org"), null);
  await associerAdresse(base, "Test.Rhea@gmail.com", "K0101");
  assert.equal(await matriculeDeLAdresse(base, "test.rhea@gmail.com"), "K0101");
  assert.equal(await matriculeDeLAdresse(base, "morgane.moreau@kalyo.example"), null);
  await assert.rejects(associerAdresse(base, "x@gmail.com", "K9999"), /matricule inconnu/);
});

test("les liens Drive : un Google Doc s'ouvre dans Docs, un PDF dans Drive ; un document local n'en a pas", () => {
  const lien = liensDrive({
    dossier: "d",
    jeton: null,
    dossiers: {},
    fichiers: {
      "1Doc": { document: "DRV-A", nom: "A", mimeType: "application/vnd.google-apps.document", version: "1", dossier: "d", chemin: "corpus/drive/DRV-A.md", acces: "tous" },
      "1Pdf": { document: "DRV-B", nom: "B.pdf", mimeType: "application/pdf", version: "1", dossier: "d", chemin: "corpus/drive/DRV-B.pdf", acces: "tous" },
      "1Non": { document: "DRV-C", nom: "C", mimeType: "application/pdf", version: "1", dossier: "d", chemin: null, acces: null, refus: "droits" },
    },
  });
  assert.equal(lien("DRV-A"), "https://docs.google.com/document/d/1Doc/edit");
  assert.equal(lien("DRV-B"), "https://drive.google.com/file/d/1Pdf/view");
  assert.equal(lien("DRV-C"), null); // écarté par ses droits : pas de lien
  assert.equal(lien("POL-TT-02"), null);
});

test("l'autorisation OAuth : portée gmail.modify seule, retour sur 127.0.0.1, PKCE en S256, jeton de rafraîchissement", async () => {
  const client = new OAuth2Client({ clientId: "client.apps.googleusercontent.com" });
  const { codeChallenge } = await client.generateCodeVerifierAsync();
  const url = new URL(adresseDAutorisation(client, "http://127.0.0.1:5123", codeChallenge!, "etat-1"));
  assert.deepEqual(PORTEES, ["https://www.googleapis.com/auth/gmail.modify"]);
  const p = url.searchParams;
  assert.equal(p.get("scope"), PORTEES[0]);
  assert.equal(p.get("redirect_uri"), "http://127.0.0.1:5123");
  assert.equal(p.get("code_challenge_method"), "S256");
  assert.equal(p.get("code_challenge"), codeChallenge);
  assert.equal(p.get("access_type"), "offline");
  assert.equal(p.get("state"), "etat-1");
});

// Un faux serveur de Rhéa, qui répond comme POST /ask : en Server-Sent Events, en morceaux, avec un battement de cœur
async function fauxServeur(t: TestContext, repondre: (req: http.IncomingMessage, corps: any, res: http.ServerResponse) => void) {
  const recues: { chemin: string; matricule: string; corps: any }[] = [];
  const serveur = http.createServer(async (req, res) => {
    let texte = "";
    for await (const morceau of req) texte += morceau;
    const corps = JSON.parse(texte);
    recues.push({ chemin: req.url!, matricule: String(req.headers["x-matricule"]), corps });
    repondre(req, corps, res);
  });
  await new Promise<void>((pret) => serveur.listen(0, "127.0.0.1", pret));
  t.after(() => serveur.close());
  return { adresse: `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`, recues };
}
const sse = (nom: string, donnees: unknown) => `event: ${nom}\ndata: ${JSON.stringify(donnees)}\n\n`;

test("le client lit le flux du serveur de Rhéa : texte, sources, demande d'accord et observation", async (t) => {
  const { adresse, recues } = await fauxServeur(t, (req, _corps, res) => {
    if (req.url !== "/ask") return res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const flux = [sse("etape", { nom: "recherche" }), ": \n\n", sse("confirmation", { id: "d-1", action: "ouvrir un ticket" }), sse("texte", { texte: "Trois jours." }), sse("sources", { citees: [{ id: "POL-TT-02#3", document: "POL-TT-02", titre: "Accord", score: 0.8, texte: "…" }], inventees: [] }), sse("fin", { observation: "obs-9", degrade: false })].join("");
    res.write(flux.slice(0, 37)); // un événement coupé en deux morceaux
    setTimeout(() => res.end(flux.slice(37)), 10);
  });
  const rhea = rheaParHttp(adresse);
  const accords: string[] = [];
  const reponse = await rhea.poser("K0101", "Combien de jours ?", [], (id, action) => accords.push(`${id} ${action}`));
  assert.deepEqual(reponse, { texte: "Trois jours.", sources: [{ id: "POL-TT-02#3", document: "POL-TT-02", titre: "Accord" }], observation: "obs-9", degradee: false });
  assert.deepEqual(accords, ["d-1 ouvrir un ticket"]);
  assert.equal(await rhea.confirmer("K0101", "d-1", false), true);
  assert.deepEqual(recues.map((r) => [r.chemin, r.matricule, r.corps]), [
    ["/ask", "K0101", { question: "Combien de jours ?", historique: [] }],
    ["/ask/confirmation", "K0101", { id: "d-1", accord: false }],
  ]);
});

test("une erreur du serveur, avant ou pendant le flux, devient une erreur", async (t) => {
  const { adresse } = await fauxServeur(t, (_req, corps, res) => {
    if (corps.question === "trop") return res.writeHead(503, { "Content-Type": "application/json" }).end('{"erreur":"Rhéa reçoit trop de questions"}');
    res.writeHead(200, { "Content-Type": "text/event-stream" }).end(sse("erreur", { message: "Rhéa n'a pas pu terminer sa réponse." }));
  });
  const rhea = rheaParHttp(adresse);
  await assert.rejects(rhea.poser("K0101", "trop", [], () => {}), /trop de questions/);
  await assert.rejects(rhea.poser("K0101", "autre", [], () => {}), /pas pu terminer/);
});

// Les courriels d'exemple : insérés sans envoi, sans doublon, retrouvés par leur Message-ID, retirés à la corbeille
test("les exemples s'insèrent sous le libellé RH sans doublon, Rhéa les traite, et ils partent à la corbeille", async (t) => {
  const gmail = new FauxGmail();
  await gmail.demarrer();
  t.after(() => gmail.arreter());
  const client = new ClientGmail({ jeton: async () => gmail.jeton, adresse: gmail.adresse, attendre: async () => {} });
  const maintenant = new Date("2026-12-15T10:00:00Z");
  const premier = await insererLesExemples(client, "RH", maintenant);
  assert.equal(premier.inseres.length, EXEMPLES.length);
  assert.deepEqual((await insererLesExemples(client, "RH", maintenant)).inseres, []); // relancée : rien de plus
  const fils = gmail.liste();
  assert.equal(fils.length, EXEMPLES.length);
  const eric = fils.find((f) => f.messages[0].sujet === "Repas avec un client à Paris")!.messages[0];
  assert.equal(eric.de, "Éric Leblanc <eric.leblanc@kalyo.example>"); // le nom, encodé en UTF-8, relu tel quel
  assert.deepEqual(eric.libelles.sort(), ["INBOX", "RH", "UNREAD"]);

  // Rhéa les lit comme des courriels arrivés : l'adresse inconnue reste à un humain, sans question posée
  const { rhea, posees } = fausseRhea(REPONSES);
  const annuaire = Object.fromEntries(EXEMPLES.filter((e) => e.email.endsWith("@kalyo.example")).map((e, i) => [e.email, { matricule: `K${String(i + 1).padStart(4, "0")}`, prenom: e.nom.split(" ")[0] }]));
  const bilan = await preparerLesBrouillons({ ...preparation(client, rhea), annuaire: async (email) => annuaire[email] ?? null });
  assert.equal(posees.length, EXEMPLES.length - 1);
  assert.ok(bilan.aLaMain.some((l) => l.includes("Salaires chez Kalyo : expéditeur inconnu")));
  assert.equal(gmail.envoisRefuses, 0);

  const { retires } = await retirerLesExemples(client);
  assert.equal(retires.length, EXEMPLES.length);
  assert.ok(gmail.liste().every((f) => f.messages.every((m) => m.libelles.includes("TRASH")))); // brouillons compris
  assert.equal((await retirerLesExemples(client)).retires.length, 0); // déjà à la corbeille
  assert.equal((await insererLesExemples(client, "RH", maintenant)).inseres.length, EXEMPLES.length); // et on peut les remettre
});

// Un délai par requête : une API qui ne répond plus fait échouer l'appel (statut 0), et le passage s'arrête
test("une boîte ou un Drive qui ne répondent plus : l'appel échoue au bout du délai, sans nouvel essai", async (t) => {
  const muet = http.createServer(() => {}); // accepte la connexion, ne répond jamais
  await new Promise<void>((pret) => muet.listen(0, "127.0.0.1", pret));
  t.after(() => muet.close());
  muet.unref();
  const adresse = `http://127.0.0.1:${(muet.address() as AddressInfo).port}`;
  const attentes: number[] = [];
  const gmail = new ClientGmail({ jeton: async () => "j", adresse, delai: 150, attendre: async (ms) => void attentes.push(ms) });
  const debut = performance.now();
  await assert.rejects(gmail.adresse(), (e: unknown) => e instanceof ErreurGmail && e.statut === 0 && e.raison === "delai" && /pas de réponse en 0.15 s/.test(e.message));
  assert.ok(performance.now() - debut < 2000);
  assert.deepEqual(attentes, []); // pas de nouvel essai
  const { rhea } = fausseRhea(REPONSES);
  await assert.rejects(preparerLesBrouillons(preparation(gmail, rhea)), /pas de réponse/);
  const drive = new ClientDrive({ jeton: async () => "j", adresse, delai: 150, attendre: async () => {} });
  await assert.rejects(drive.fichier("1Abc"), /Drive 0 delai : pas de réponse en 0.15 s/);
  // Un serveur arrêté : une erreur de réseau, statut 0 aussi
  const ferme = new ClientGmail({ jeton: async () => "j", adresse: "http://127.0.0.1:9", delai: 1000 });
  await assert.rejects(ferme.adresse(), (e: unknown) => e instanceof ErreurGmail && e.statut === 0 && e.raison === "reseau");
});

// Une question à laquelle Rhéa n'a pas pu répondre (sa réponse a échoué) : notée, le passage continue avec les autres fils
test("une réponse de Rhéa en échec n'arrête pas le passage : le fil est noté et repris au passage suivant", async (t) => {
  const { gmail, ids, client } = await boite(t);
  let echoue = true;
  const { rhea } = fausseRhea(REPONSES);
  const poser = rhea.poser;
  rhea.poser = async (matricule, question, historique, confirmer) => {
    if (echoue && question.includes("télétravail")) throw new ErreurDeRhea("Rhéa n'a pas pu terminer sa réponse.");
    return poser(matricule, question, historique, confirmer);
  };
  const p = preparation(client, rhea);
  const bilan = await preparerLesBrouillons(p);
  assert.deepEqual(bilan.erreurs, [`${ids.teletravail.fil} Jours de télétravail : Rhéa n'a pas pu répondre (Rhéa n'a pas pu terminer sa réponse.), repris au passage suivant`]);
  assert.equal(bilan.brouillons.length, 1); // le parrainage, lui, a son brouillon
  echoue = false;
  assert.equal((await preparerLesBrouillons(p)).brouillons.length, 1); // le télétravail, au passage suivant
  assert.equal(gmail.envoisRefuses, 0);
});
