// Ce que Rhéa demande à l'API Google Drive (chapitre 16, leçon 2), en requêtes HTTP simples : lister un dossier, lire un
// fichier, ses droits, et la liste des changements (leçon 4). Pas le SDK complet de Google (googleapis) : huit appels
// suffisent, et chacun se lit en entier. L'adresse se change : les tests et les démonstrations parlent à un faux Drive
// (faux-drive.ts), qui répond comme le vrai. Le jeton d'accès vient d'ailleurs (jeton.ts) : ce module ne voit aucun secret
export const ADRESSE_DRIVE = "https://www.googleapis.com";

export const DOSSIER = "application/vnd.google-apps.folder";
export const GOOGLE_DOC = "application/vnd.google-apps.document";
export const PDF = "application/pdf";

// Les champs qu'on demande pour un fichier : sans fields, l'API n'en rend que quatre. version augmente à chaque
// changement du fichier sur le serveur, contenu comme droits : c'est elle qui dit s'il faut le relire
export const CHAMPS_FICHIER = "id,name,mimeType,parents,trashed,createdTime,modifiedTime,version,size,properties";

export type FichierDrive = {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  trashed?: boolean;
  createdTime: string;
  modifiedTime: string;
  version?: string;
  size?: string;
  properties?: Record<string, string>; // des paires clé-valeur posées sur le fichier par une application (date_effet…)
};

// Un droit sur un fichier : à qui (une personne, un groupe, tout un domaine, n'importe qui ayant le lien) et lequel
export type Permission = {
  id: string;
  type: "user" | "group" | "domain" | "anyone";
  role: "owner" | "organizer" | "fileOrganizer" | "writer" | "commenter" | "reader";
  emailAddress?: string;
  domain?: string;
  deleted?: boolean; // le compte de cette personne ou de ce groupe a été supprimé
};

// Un changement (leçon 4) : removed, le fichier a disparu de ce que le compte voit (supprimé, ou accès retiré)
export type Changement = { fileId: string; removed: boolean; time: string; file?: FichierDrive };

// Leçon 4 : un canal de notifications. Drive prévient l'adresse donnée qu'il y a du nouveau, sans dire quoi
export type Canal = { id: string; resourceId: string; expiration: string };

export class ErreurDrive extends Error {
  readonly statut: number;
  readonly raison: string; // la raison que donne Google : notFound, rateLimitExceeded…
  constructor(statut: number, raison: string, message: string) {
    super(`Drive ${statut} ${raison} : ${message}`);
    this.statut = statut;
    this.raison = raison;
  }
}

// Une erreur passagère : trop de requêtes (429, ou 403 pour un quota par minute), ou le serveur en difficulté (5xx).
// On réessaie celles-là, et elles seules : un 403 « droits insuffisants » ou un 404 ne passeront pas en insistant
export const passagere = (e: ErreurDrive) =>
  e.statut === 429 || e.statut >= 500 || (e.statut === 403 && ["rateLimitExceeded", "userRateLimitExceeded"].includes(e.raison));

// L'attente avant le n-ième nouvel essai, celle que recommande Google : 2^n secondes, plus jusqu'à une seconde au hasard
// (que des clients repartis ensemble ne reviennent pas ensemble), au plus 32 secondes
export const attenteDrive = (essai: number, hasard = Math.random()) => Math.min(2 ** essai * 1000 + Math.floor(hasard * 1000), 32_000);

// Le délai d'une requête, de l'envoi à la fin de la lecture du corps. Sans lui, une API qui ne répond plus bloque le
// passage jusqu'au délai de fetch (300 s pour les en-têtes, aucun pour le corps). Une requête qui le dépasse, ou que le
// réseau coupe, échoue avec le statut 0 : on ne la réessaie pas, le passage s'arrête, le suivant reprendra
export const DELAI_REQUETE = 30_000;

// fetch avec ce délai : un dépassement ou une coupure du réseau devient une erreur de statut 0 (fabriquer), qui dit
// laquelle des deux et combien de temps on a attendu
export async function avecDelai<T>(delai: number, appel: (signal: AbortSignal) => Promise<T>, fabriquer: (raison: string, message: string) => Error): Promise<T> {
  try {
    return await appel(AbortSignal.timeout(delai));
  } catch (erreur) {
    if (erreur instanceof DOMException && erreur.name === "TimeoutError") throw fabriquer("delai", `pas de réponse en ${delai / 1000} s`);
    if (erreur instanceof TypeError) throw fabriquer("reseau", `${erreur.message}${erreur.cause instanceof Error ? ` (${erreur.cause.message})` : ""}`);
    throw erreur;
  }
}

type Options = {
  jeton: () => Promise<string>; // un jeton d'accès valide, renouvelé par l'appelant quand il expire
  adresse?: string;
  essais?: number; // nouveaux essais au plus, après le premier
  attendre?: (ms: number) => Promise<void>; // les tests n'attendent pas vraiment
  delai?: number; // en millisecondes (DELAI_REQUETE)
};

export class ClientDrive {
  readonly #options: Required<Options>;
  constructor(options: Options) {
    this.#options = { adresse: ADRESSE_DRIVE, essais: 5, attendre: (ms) => new Promise((fini) => setTimeout(fini, ms)), delai: DELAI_REQUETE, ...options };
  }

  // Une requête, réessayée tant que l'erreur est passagère : un GET, ou un POST quand il y a un corps (leçon 4).
  // supportsAllDrives : les fichiers des drives partagés aussi, pas seulement ceux de « Mon Drive » ; channels/stop ne
  // touche aucun fichier et ne prend pas ce paramètre
  async #requete(chemin: string, parametres: Record<string, string> = {}, corps?: object): Promise<Response> {
    const url = new URL(`/drive/v3/${chemin}`, this.#options.adresse);
    const communs = chemin === "channels/stop" ? {} : { supportsAllDrives: "true" };
    for (const [cle, valeur] of Object.entries({ ...communs, ...parametres })) url.searchParams.set(cle, valeur);
    for (let essai = 0; ; essai++) {
      const authorization = `Bearer ${await this.#options.jeton()}`;
      // Le corps est lu ici, sous le même délai (un export peut se figer au milieu), puis rendu dans une Response
      const { reponse, octets } = await avecDelai(
        this.#options.delai,
        async (signal) => {
          const reponse = await fetch(
            url,
            corps ? { method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(corps), signal } : { headers: { authorization }, signal },
          );
          return { reponse, octets: await reponse.arrayBuffer() };
        },
        (raison, message) => new ErreurDrive(0, raison, message),
      );
      if (reponse.ok) return new Response([204, 205, 304].includes(reponse.status) ? null : octets, { status: reponse.status, headers: reponse.headers });
      const lu = (() => {
        try {
          return JSON.parse(new TextDecoder().decode(octets)) as { error?: { message?: string; errors?: { reason?: string }[] } };
        } catch {
          return null;
        }
      })();
      const erreur = new ErreurDrive(reponse.status, lu?.error?.errors?.[0]?.reason ?? "inconnue", lu?.error?.message ?? reponse.statusText);
      if (!passagere(erreur) || essai >= this.#options.essais) throw erreur;
      await this.#options.attendre(attenteDrive(essai));
    }
  }

  // Les fichiers et sous-dossiers d'un dossier, page par page : l'API en rend au plus 1 000 à la fois, et un
  // nextPageToken tant qu'il en reste
  async *contenuDu(dossier: string): AsyncGenerator<FichierDrive> {
    let page: string | undefined;
    do {
      const reponse = await this.#requete("files", {
        q: `'${dossier}' in parents and trashed = false`,
        fields: `nextPageToken,files(${CHAMPS_FICHIER})`,
        pageSize: "1000",
        includeItemsFromAllDrives: "true",
        ...(page && { pageToken: page }),
      });
      const lu = (await reponse.json()) as { files: FichierDrive[]; nextPageToken?: string };
      yield* lu.files;
      page = lu.nextPageToken;
    } while (page);
  }

  async fichier(id: string): Promise<FichierDrive> {
    return (await this.#requete(`files/${id}`, { fields: CHAMPS_FICHIER })).json() as Promise<FichierDrive>;
  }

  // Un Google Doc n'a pas de fichier à télécharger : on l'exporte, ici en Markdown, qui garde les titres (le découpage du
  // chapitre 5 s'en sert). L'export est limité à 10 Mo
  async exporter(id: string, format = "text/markdown"): Promise<string> {
    return (await this.#requete(`files/${id}/export`, { mimeType: format })).text();
  }

  // Un fichier ordinaire (un PDF) : son contenu, tel quel
  async telecharger(id: string): Promise<Buffer> {
    return Buffer.from(await (await this.#requete(`files/${id}`, { alt: "media" })).arrayBuffer());
  }

  // Les droits d'un fichier, page par page (100 au plus par page)
  async droits(id: string): Promise<Permission[]> {
    const droits: Permission[] = [];
    let page: string | undefined;
    do {
      const reponse = await this.#requete(`files/${id}/permissions`, {
        fields: "nextPageToken,permissions(id,type,role,emailAddress,domain,deleted)",
        pageSize: "100",
        ...(page && { pageToken: page }),
      });
      const lu = (await reponse.json()) as { permissions: Permission[]; nextPageToken?: string };
      droits.push(...lu.permissions);
      page = lu.nextPageToken;
    } while (page);
    return droits;
  }

  // Leçon 4 : le repère de départ des changements, à demander avant de tout lister, pour ne rien perdre de ce qui change
  // pendant la synchronisation complète
  async jetonDeDepart(): Promise<string> {
    const lu = (await (await this.#requete("changes/startPageToken")).json()) as { startPageToken: string };
    return lu.startPageToken;
  }

  // Leçon 4 : les changements depuis un repère, du plus ancien au plus récent, page après page ; à la dernière page,
  // newStartPageToken, le repère de la prochaine fois. includeRemoved : aussi les fichiers supprimés ou devenus invisibles
  async changements(depuis: string): Promise<{ changements: Changement[]; prochain: string }> {
    const changements: Changement[] = [];
    let page = depuis;
    for (;;) {
      const reponse = await this.#requete("changes", {
        pageToken: page,
        fields: `nextPageToken,newStartPageToken,changes(fileId,removed,time,file(${CHAMPS_FICHIER}))`,
        pageSize: "1000",
        includeRemoved: "true",
        includeItemsFromAllDrives: "true",
      });
      const lu = (await reponse.json()) as { changes: Changement[]; nextPageToken?: string; newStartPageToken?: string };
      changements.push(...lu.changes);
      if (lu.newStartPageToken) return { changements, prochain: lu.newStartPageToken };
      if (!lu.nextPageToken) throw new Error("Drive : ni page suivante ni nouveau repère");
      page = lu.nextPageToken;
    }
  }

  // Leçon 4 : demander à Drive de prévenir une adresse HTTPS publique à chaque changement, pendant une semaine au plus.
  // secret : renvoyé par Drive avec chaque notification, il prouve qu'elle vient bien de lui
  async surveiller(depuis: string, canal: { id: string; adresse: string; secret: string; jours?: number }): Promise<Canal> {
    const expiration = String(Date.now() + Math.min(canal.jours ?? 7, 7) * 86_400_000 - 60_000);
    const reponse = await this.#requete("changes/watch", { pageToken: depuis, includeRemoved: "true", includeItemsFromAllDrives: "true" }, {
      id: canal.id,
      type: "web_hook",
      address: canal.adresse,
      token: canal.secret,
      expiration,
    });
    return (await reponse.json()) as Canal;
  }

  async arreterLaSurveillance(canal: Pick<Canal, "id" | "resourceId">) {
    await this.#requete("channels/stop", {}, { id: canal.id, resourceId: canal.resourceId });
  }
}
