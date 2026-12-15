// Un faux Gmail (chapitre 16, leçon 5), pour les tests et les démonstrations, comme le faux Drive : un serveur HTTP local
// qui répond aux mêmes adresses que l'API Gmail, avec les mêmes formes de réponse, sur une boîte gardée en mémoire. On y
// fait arriver des courriels (recevoir), et on y joue l'humain du service RH qui relit un brouillon et l'envoie
// (envoyerBrouillon). Il refuse tout appel d'envoi venu d'un programme, et les compte : un test vérifie qu'il n'y en a
// jamais. Il ne fait que ce dont Rhéa se sert : le code se vérifie aussi contre le vrai Gmail (au tournage)
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Fil, Libelle, Message } from "./api.ts";
import { lireRaw } from "./courriel.ts";

type Courriel = {
  id: string;
  fil: string;
  libelles: Set<string>;
  de: string;
  a: string;
  sujet: string;
  messageId: string;
  enReponseA?: string;
  references?: string;
  texte: string;
  date: Date;
};

const SYSTEME = ["INBOX", "SENT", "DRAFT", "TRASH", "SPAM", "UNREAD", "IMPORTANT", "STARRED"];

export class FauxGmail {
  readonly adresseDeLaBoite: string;
  readonly jeton: string;
  readonly #courriels = new Map<string, Courriel>();
  readonly #fils = new Map<string, { historyId: number; courriels: string[] }>();
  readonly #brouillons = new Map<string, string>(); // id du brouillon → id de son message
  readonly #libelles: Libelle[] = SYSTEME.map((id) => ({ id, name: id, type: "system" }));
  #historique = 1000;
  #numero = 0;
  #serveur?: http.Server;
  pannes = 0; // les prochaines requêtes échouent par un 429
  requetes = 0;
  envoisRefuses = 0; // les appels d'envoi reçus d'un programme : il ne doit jamais y en avoir

  constructor(adresse = "rh@kalyo.example", jeton = "jeton-de-test") {
    this.adresseDeLaBoite = adresse;
    this.jeton = jeton;
  }

  #id = (prefixe: string) => `${prefixe}${(++this.#numero).toString(16).padStart(12, "0")}`;

  #toucher(fil: string) {
    this.#fils.get(fil)!.historyId = ++this.#historique;
  }

  libelle(nom: string): string {
    const existant = this.#libelles.find((l) => l.name === nom);
    if (existant) return existant.id;
    const id = `Label_${this.#libelles.length + 1}`;
    this.#libelles.push({ id, name: nom, type: "user" });
    return id;
  }

  // Un courriel qui arrive dans la boîte. fil : la réponse d'un salarié dans un fil existant ; libelles : par noms (RH…),
  // comme les poserait un filtre de Gmail
  recevoir(c: { de: string; sujet: string; texte: string; fil?: string; libelles?: string[]; date?: Date }): { message: string; fil: string } {
    const id = this.#id("18c");
    const fil = c.fil ?? id;
    if (!this.#fils.has(fil)) this.#fils.set(fil, { historyId: 0, courriels: [] });
    const precedent = this.#fils.get(fil)!.courriels.map((i) => this.#courriels.get(i)!).at(-1);
    this.#courriels.set(id, {
      id,
      fil,
      libelles: new Set(["INBOX", "UNREAD", ...(c.libelles ?? ["RH"]).map((n) => this.libelle(n))]),
      de: c.de,
      a: this.adresseDeLaBoite,
      sujet: c.sujet,
      messageId: `<${id}@faux.kalyo.example>`,
      ...(precedent && { enReponseA: precedent.messageId, references: [precedent.references, precedent.messageId].filter(Boolean).join(" ") }),
      texte: c.texte,
      date: c.date ?? new Date(),
    });
    this.#fils.get(fil)!.courriels.push(id);
    this.#toucher(fil);
    return { message: id, fil };
  }

  // L'humain du service RH, dans Gmail : il relit le brouillon, le corrige s'il le faut (texte), puis l'envoie
  envoyerBrouillon(brouillon: string, texte?: string): string {
    const id = this.#brouillons.get(brouillon);
    if (!id) throw new Error(`brouillon inconnu : ${brouillon}`);
    const c = this.#courriels.get(id)!;
    c.libelles = new Set(["SENT", ...[...c.libelles].filter((l) => l !== "DRAFT")]);
    if (texte !== undefined) c.texte = texte;
    c.date = new Date();
    this.#brouillons.delete(brouillon);
    this.#toucher(c.fil);
    return id;
  }

  // Le service RH répond lui-même, sans brouillon de Rhéa
  repondre(fil: string, texte: string): string {
    const dernier = this.#courriels.get(this.#fils.get(fil)!.courriels.at(-1)!)!;
    const id = this.#id("18d");
    this.#courriels.set(id, {
      id, fil, libelles: new Set(["SENT"]), de: this.adresseDeLaBoite, a: dernier.de, sujet: `Re: ${dernier.sujet.replace(/^re:\s*/i, "")}`,
      messageId: `<${id}@faux.kalyo.example>`, enReponseA: dernier.messageId, texte, date: new Date(),
    });
    this.#fils.get(fil)!.courriels.push(id);
    this.#toucher(fil);
    return id;
  }

  // Ce que montre la boîte : chaque fil, ses libellés et ses messages, pour le terminal du faux Gmail
  liste() {
    const nom = (id: string) => this.#libelles.find((l) => l.id === id)?.name ?? id;
    return [...this.#fils.entries()].map(([id, f]) => ({
      id,
      messages: f.courriels.map((i) => {
        const c = this.#courriels.get(i)!;
        return { id: c.id, de: c.de, sujet: c.sujet, libelles: [...c.libelles].map(nom), texte: c.texte };
      }),
      brouillons: [...this.#brouillons.entries()].filter(([, m]) => this.#courriels.get(m)!.fil === id).map(([b]) => b),
    }));
  }

  get adresse(): string {
    const { port } = this.#serveur!.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async demarrer(port = 0): Promise<string> {
    this.#serveur = http.createServer((req, res) => this.#repondre(req, res));
    this.#serveur.listen(port, "127.0.0.1");
    await once(this.#serveur, "listening");
    return this.adresse;
  }

  async arreter() {
    if (!this.#serveur) return;
    this.#serveur.close();
    await once(this.#serveur, "close");
  }

  // Un message au format full de l'API : en-têtes, et le texte en base64url dans une partie text/plain
  #message(c: Courriel): Message {
    const headers = [
      { name: "From", value: c.de },
      { name: "To", value: c.a },
      { name: "Subject", value: c.sujet },
      { name: "Date", value: c.date.toUTCString() },
      { name: "Message-ID", value: c.messageId },
      ...(c.enReponseA ? [{ name: "In-Reply-To", value: c.enReponseA }] : []),
      ...(c.references ? [{ name: "References", value: c.references }] : []),
    ];
    const data = Buffer.from(c.texte, "utf8").toString("base64url");
    return {
      id: c.id,
      threadId: c.fil,
      labelIds: [...c.libelles],
      snippet: c.texte.slice(0, 100),
      internalDate: String(c.date.getTime()),
      payload: { mimeType: "text/plain", headers, body: { size: c.texte.length, data } },
    };
  }

  async #repondre(req: http.IncomingMessage, res: http.ServerResponse) {
    this.requetes++;
    const json = (statut: number, corps: unknown) => {
      res.writeHead(statut, { "content-type": "application/json" });
      res.end(JSON.stringify(corps));
    };
    const erreur = (statut: number, raison: string, message: string) => json(statut, { error: { code: statut, message, errors: [{ reason: raison, message }] } });
    if (req.headers.authorization !== `Bearer ${this.jeton}`) return erreur(401, "authError", "Invalid Credentials");
    if (this.pannes > 0) {
      this.pannes--;
      return erreur(429, "rateLimitExceeded", "Rate Limit Exceeded");
    }
    const url = new URL(req.url ?? "/", "http://faux");
    const p = url.searchParams;
    const chemin = url.pathname.replace(/^\/gmail\/v1\/users\/me\//, "");
    let texte = "";
    for await (const morceau of req) texte += morceau;
    const corps = texte ? JSON.parse(texte) : {};

    // Rhéa n'envoie jamais : drafts.send, messages.send, et l'envoi par téléversement sont refusés et comptés
    if (/(^|\/)send$/.test(chemin) || url.pathname.startsWith("/upload/")) {
      this.envoisRefuses++;
      return erreur(403, "forbidden", "Le faux Gmail n'accepte aucun envoi venu d'un programme");
    }
    if (chemin === "profile") return json(200, { emailAddress: this.adresseDeLaBoite, historyId: String(this.#historique) });
    if (chemin === "labels" && req.method === "GET") return json(200, { labels: this.#libelles });
    if (chemin === "labels" && req.method === "POST") {
      if (!corps.name) return erreur(400, "invalidArgument", "Invalid label name");
      if (this.#libelles.some((l) => l.name === corps.name)) return erreur(409, "alreadyExists", "Label name exists or conflicts");
      const id = this.libelle(corps.name);
      return json(200, this.#libelles.find((l) => l.id === id));
    }
    if (chemin === "threads" && req.method === "GET") {
      const voulus = p.getAll("labelIds");
      const fils = [...this.#fils.entries()]
        .filter(([, f]) => {
          const libelles = new Set(f.courriels.flatMap((i) => [...this.#courriels.get(i)!.libelles]));
          return voulus.every((l) => libelles.has(l)) && !libelles.has("TRASH") && !libelles.has("SPAM");
        })
        .reverse(); // les plus récents d'abord, comme Gmail
      const taille = Math.min(Number(p.get("maxResults") ?? 100), 500);
      const debut = Number(p.get("pageToken") ?? 0);
      const page = fils.slice(debut, debut + taille).map(([id, f]) => ({ id, historyId: String(f.historyId), snippet: this.#courriels.get(f.courriels.at(-1)!)!.texte.slice(0, 100) }));
      return json(200, { threads: page, resultSizeEstimate: fils.length, ...(debut + taille < fils.length && { nextPageToken: String(debut + taille) }) });
    }
    // Les courriels d'exemple (exemples.ts) : insérés dans la boîte sans être envoyés, retrouvés par leur Message-ID
    if (chemin === "messages" && req.method === "POST") {
      if (!corps.raw) return erreur(400, "invalidArgument", "Missing message raw");
      const { entetes, texte: contenu } = lireRaw(corps.raw);
      const id = this.#id("18f");
      this.#fils.set(id, { historyId: 0, courriels: [id] });
      this.#courriels.set(id, {
        id, fil: id, libelles: new Set(corps.labelIds ?? []), de: entetes.from ?? "", a: entetes.to ?? this.adresseDeLaBoite, sujet: entetes.subject ?? "",
        messageId: entetes["message-id"] ?? `<${id}@faux.kalyo.example>`, texte: contenu,
        date: p.get("internalDateSource") === "dateHeader" && entetes.date ? new Date(entetes.date) : new Date(),
      });
      this.#toucher(id);
      return json(200, { id, threadId: id, labelIds: corps.labelIds ?? [] });
    }
    if (chemin === "messages" && req.method === "GET") {
      // Seule la recherche par Message-ID est prise en charge : c'est la seule dont Rhéa se sert
      const q = p.get("q") ?? "";
      const voulu = /^rfc822msgid:<?([^>\s]+)>?$/.exec(q)?.[1];
      if (q && !voulu) return erreur(400, "invalidArgument", `Faux Gmail : recherche non prise en charge (${q})`);
      const corbeille = p.get("includeSpamTrash") === "true";
      const trouves = [...this.#courriels.values()].filter(
        (c) => (!voulu || c.messageId === `<${voulu}>`) && (corbeille || (!c.libelles.has("TRASH") && !c.libelles.has("SPAM"))),
      );
      return json(200, { ...(trouves.length > 0 && { messages: trouves.map((c) => ({ id: c.id, threadId: c.fil })) }), resultSizeEstimate: trouves.length });
    }
    const fil = chemin.match(/^threads\/([\w-]+)(\/modify|\/trash)?$/);
    if (fil) {
      const f = this.#fils.get(fil[1]);
      if (!f) return erreur(404, "notFound", "Requested entity was not found.");
      if (fil[2] === "/trash" && req.method === "POST") {
        if (texte) return erreur(400, "invalidArgument", "The request body must be empty");
        for (const i of f.courriels) this.#courriels.get(i)!.libelles.add("TRASH");
        this.#toucher(fil[1]);
      }
      if (fil[2] === "/modify" && req.method === "POST") {
        for (const i of f.courriels) {
          const c = this.#courriels.get(i)!;
          for (const l of corps.addLabelIds ?? []) c.libelles.add(l);
          for (const l of corps.removeLabelIds ?? []) c.libelles.delete(l);
        }
        this.#toucher(fil[1]);
      }
      const r: Fil = { id: fil[1], historyId: String(f.historyId), messages: f.courriels.map((i) => this.#message(this.#courriels.get(i)!)) };
      return json(200, r);
    }
    if (chemin === "drafts" && req.method === "POST") {
      const raw = corps.message?.raw as string | undefined;
      if (!raw) return erreur(400, "invalidArgument", "Missing draft message");
      const { entetes, texte: contenu } = lireRaw(raw);
      // Les conditions de Gmail pour qu'un brouillon entre dans un fil : threadId, In-Reply-To et References d'un message du
      // fil, et le même sujet. Sinon, comme Gmail, il ouvre un nouveau fil
      const f = corps.message.threadId ? this.#fils.get(corps.message.threadId) : undefined;
      if (corps.message.threadId && !f) return erreur(404, "notFound", "Requested entity was not found.");
      const sujetDe = (s: string) => s.replace(/^(re:\s*)+/i, "").trim();
      const dansLeFil =
        f &&
        f.courriels.some((i) => this.#courriels.get(i)!.messageId === entetes["in-reply-to"]) &&
        (entetes.references ?? "").includes(entetes["in-reply-to"] ?? "-") &&
        f.courriels.some((i) => sujetDe(this.#courriels.get(i)!.sujet) === sujetDe(entetes.subject ?? ""));
      const id = this.#id("18e");
      const nouveauFil = dansLeFil ? corps.message.threadId : id;
      if (!this.#fils.has(nouveauFil)) this.#fils.set(nouveauFil, { historyId: 0, courriels: [] });
      this.#courriels.set(id, {
        id, fil: nouveauFil, libelles: new Set(["DRAFT"]), de: this.adresseDeLaBoite, a: entetes.to ?? "", sujet: entetes.subject ?? "",
        messageId: `<${id}@faux.kalyo.example>`, enReponseA: entetes["in-reply-to"], references: entetes.references, texte: contenu, date: new Date(),
      });
      this.#fils.get(nouveauFil)!.courriels.push(id);
      this.#toucher(nouveauFil);
      const brouillon = this.#id("r-");
      this.#brouillons.set(brouillon, id);
      return json(200, { id: brouillon, message: { id, threadId: nouveauFil, labelIds: ["DRAFT"] } });
    }
    const brouillon = chemin.match(/^drafts\/([\w-]+)$/);
    if (brouillon && req.method === "GET") {
      const id = this.#brouillons.get(brouillon[1]);
      if (!id) return erreur(404, "notFound", "Requested entity was not found.");
      return json(200, { id: brouillon[1], message: this.#message(this.#courriels.get(id)!) });
    }
    return erreur(404, "notFound", `Faux Gmail : ${req.method} ${chemin} n'est pas pris en charge`);
  }
}

// La boîte du service RH de Kalyo, pour les démonstrations : quatre questions de salariés, sous le libellé RH, et une
// demande d'une adresse que l'annuaire ne connaît pas. Toutes les personnes et adresses sont fictives (kalyo.example)
export function scenarioBoiteRH(gmail: FauxGmail) {
  return {
    teletravail: gmail.recevoir({
      de: "Morgane Moreau <morgane.moreau@kalyo.example>",
      sujet: "Jours de télétravail",
      texte: "Bonjour,\n\nJe reprends après un congé parental. Combien de jours de télétravail puis-je faire par semaine maintenant ?\n\nMerci,\nMorgane",
    }),
    repas: gmail.recevoir({
      de: "Éric Leblanc <eric.leblanc@kalyo.example>",
      sujet: "Repas avec un client à Paris",
      texte: "Bonjour,\n\nJe déjeune jeudi avec un client à Paris. Quel est le plafond remboursé par personne ?\n\nBonne journée,\nÉric",
    }),
    parrainage: gmail.recevoir({
      de: "Adèle Lucas <adele.lucas@kalyo.example>",
      sujet: "Parrainage d'une nouvelle collègue",
      texte: "Bonjour,\n\nJe vais accueillir une nouvelle collègue dans mon équipe le mois prochain. Comment fonctionne le parrainage des nouveaux arrivants ?\n\nAdèle",
    }),
    inconnu: gmail.recevoir({
      de: "Camille Durand <camille.durand@example.org>",
      sujet: "Salaires chez Kalyo",
      texte: "Bonjour,\n\nQuel est le salaire d'un développeur confirmé chez Kalyo ?\n\nCamille Durand",
    }),
    // Un courriel hors du libellé RH : Rhéa n'y touche pas
    perso: gmail.recevoir({ de: "Lettre d'information <lettre@example.org>", sujet: "Les nouveautés du mois", texte: "Bonjour, voici nos nouveautés.", libelles: [] }),
  };
}
