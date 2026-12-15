// Ce que Rhéa demande à l'API Gmail (chapitre 16, leçon 5), en requêtes HTTP simples, comme pour Drive : l'adresse de la
// boîte, ses libellés, les fils d'un libellé, un fil entier, créer un brouillon, poser un libellé sur un fil. Aucun appel
// d'envoi : ce client ne sait pas envoyer un courriel, et c'est voulu. Rhéa prépare, un humain relit et envoie.
// L'adresse se change : les tests et les démonstrations parlent à un faux Gmail (faux-gmail.ts), qui répond comme le vrai
import { attenteDrive, avecDelai, DELAI_REQUETE, passagere } from "../drive/api.ts";

export const ADRESSE_GMAIL = "https://gmail.googleapis.com";

// Un libellé de la boîte : les libellés système (INBOX, SENT, DRAFT…) et ceux de l'utilisateur (RH…), chacun avec son id
export type Libelle = { id: string; name: string; type?: "system" | "user" };

// Une partie d'un message : un message simple n'en a qu'une ; un message avec texte et HTML, ou pièces jointes, en a
// plusieurs, imbriquées. Le contenu est en base64url, dans body.data
export type Partie = {
  mimeType: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { size: number; data?: string; attachmentId?: string };
  parts?: Partie[];
};

export type Message = { id: string; threadId: string; labelIds?: string[]; snippet?: string; historyId?: string; internalDate?: string; payload?: Partie };
// historyId : augmente à chaque changement du fil (un message, un libellé, un brouillon) ; il dit s'il faut le relire
export type Fil = { id: string; historyId: string; snippet?: string; messages?: Message[] };
export type Brouillon = { id: string; message: Message };

export class ErreurGmail extends Error {
  readonly statut: number;
  readonly raison: string;
  constructor(statut: number, raison: string, message: string) {
    super(`Gmail ${statut} ${raison} : ${message}`);
    this.statut = statut;
    this.raison = raison;
  }
}

type Options = {
  jeton: () => Promise<string>;
  adresse?: string;
  essais?: number;
  attendre?: (ms: number) => Promise<void>;
  delai?: number; // en millisecondes, de l'envoi à la fin de la lecture (DELAI_REQUETE)
};

export class ClientGmail {
  readonly #options: Required<Options>;
  constructor(options: Options) {
    this.#options = { adresse: ADRESSE_GMAIL, essais: 5, attendre: (ms) => new Promise((fini) => setTimeout(fini, ms)), delai: DELAI_REQUETE, ...options };
  }

  // Une requête sur la boîte de l'utilisateur connecté (me), réessayée tant que l'erreur est passagère : mêmes règles et
  // même attente que pour Drive (quota par minute dépassé, serveur en difficulté)
  async #requete<T>(chemin: string, parametres: Record<string, string | string[]> = {}, corps?: object, methode = corps ? "POST" : "GET"): Promise<T> {
    const url = new URL(`/gmail/v1/users/me/${chemin}`, this.#options.adresse);
    for (const [cle, valeur] of Object.entries(parametres)) for (const v of [valeur].flat()) url.searchParams.append(cle, v);
    for (let essai = 0; ; essai++) {
      const authorization = `Bearer ${await this.#options.jeton()}`;
      // Un délai par requête (lecture du corps comprise) : une boîte qui ne répond plus arrête le passage en 30 s
      const { reponse, lu } = await avecDelai(
        this.#options.delai,
        async (signal) => {
          const reponse = await fetch(
            url,
            corps ? { method: methode, headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(corps), signal } : { method: methode, headers: { authorization }, signal },
          );
          return { reponse, lu: (await reponse.json().catch(() => null)) as unknown };
        },
        (raison, message) => new ErreurGmail(0, raison, message),
      );
      if (reponse.ok) return lu as T;
      const echec = lu as { error?: { message?: string; errors?: { reason?: string }[]; status?: string } } | null;
      const erreur = new ErreurGmail(reponse.status, echec?.error?.errors?.[0]?.reason ?? echec?.error?.status ?? "inconnue", echec?.error?.message ?? reponse.statusText);
      if (!passagere(erreur) || essai >= this.#options.essais) throw erreur;
      await this.#options.attendre(attenteDrive(essai));
    }
  }

  // L'adresse de la boîte : les messages qui en viennent sont les réponses du service RH, pas des questions
  async adresse(): Promise<string> {
    return (await this.#requete<{ emailAddress: string }>("profile")).emailAddress;
  }

  async libelles(): Promise<Libelle[]> {
    return (await this.#requete<{ labels?: Libelle[] }>("labels")).labels ?? [];
  }

  // Un libellé de l'utilisateur, créé s'il n'existe pas encore. « RH/Brouillon prêt » s'affiche sous RH dans Gmail
  async libelle(nom: string): Promise<Libelle> {
    const existant = (await this.libelles()).find((l) => l.name === nom);
    return existant ?? this.#requete<Libelle>("labels", {}, { name: nom, labelListVisibility: "labelShow", messageListVisibility: "show" });
  }

  // Les fils qui portent un libellé, page par page (500 au plus par page). Pour chacun : son id et son historyId,
  // pas ses messages
  async *fils(libelle: string): AsyncGenerator<Fil> {
    let page: string | undefined;
    do {
      const lu = await this.#requete<{ threads?: Fil[]; nextPageToken?: string }>("threads", { labelIds: libelle, maxResults: "500", ...(page && { pageToken: page }) });
      yield* lu.threads ?? [];
      page = lu.nextPageToken;
    } while (page);
  }

  // Un fil entier, ses messages avec leurs en-têtes et leur contenu (format full : 120 unités de quota, contre 10 pour la liste)
  async fil(id: string): Promise<Fil> {
    return this.#requete<Fil>(`threads/${id}`, { format: "full" });
  }

  // Un brouillon dans un fil. Pour qu'il y entre : threadId, les en-têtes In-Reply-To et References du message auquel il
  // répond, et le même sujet (courriel.ts). raw : le message entier au format RFC 2822, en base64url
  async creerBrouillon(raw: string, threadId: string): Promise<Brouillon> {
    return this.#requete<Brouillon>("drafts", {}, { message: { raw, threadId } });
  }

  // Poser (ou retirer) des libellés sur tous les messages d'un fil
  async marquer(fil: string, ajouter: string[], retirer: string[] = []): Promise<void> {
    await this.#requete(`threads/${fil}/modify`, {}, { addLabelIds: ajouter, removeLabelIds: retirer });
  }

  // Les courriels d'exemple (exemples.ts). Insérer un message dans la boîte, comme s'il était arrivé, sans l'envoyer à
  // personne : users.messages.insert (portée gmail.modify). La date du message est celle de son en-tête Date
  async inserer(raw: string, libelles: string[]): Promise<Message> {
    return this.#requete<Message>("messages", { internalDateSource: "dateHeader" }, { raw, labelIds: libelles });
  }

  // Les messages qui répondent à une recherche, avec la syntaxe du champ de recherche de Gmail (rfc822msgid:…). Sans
  // la corbeille ni les spams, comme Gmail par défaut
  async chercher(q: string): Promise<{ id: string; threadId: string }[]> {
    return (await this.#requete<{ messages?: { id: string; threadId: string }[] }>("messages", { q })).messages ?? [];
  }

  // Un fil à la corbeille, avec tous ses messages (et les brouillons qu'il contient). Gmail le supprime pour de bon
  // au bout de 30 jours ; on peut l'en sortir d'ici là. Rhéa ne supprime jamais rien définitivement
  async mettreALaCorbeille(fil: string): Promise<void> {
    await this.#requete(`threads/${fil}/trash`, {}, undefined, "POST"); // corps vide, comme le veut l'API
  }
}
