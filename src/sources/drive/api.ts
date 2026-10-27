// Ce que Rhéa demande à l'API Google Drive (chapitre 16, leçon 2), en requêtes HTTP simples : lister un dossier, lire un
// fichier, ses droits, et la liste des changements (leçon 4). Pas le SDK complet de Google (googleapis) : six appels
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

type Options = {
  jeton: () => Promise<string>; // un jeton d'accès valide, renouvelé par l'appelant quand il expire
  adresse?: string;
  essais?: number; // nouveaux essais au plus, après le premier
  attendre?: (ms: number) => Promise<void>; // les tests n'attendent pas vraiment
};

export class ClientDrive {
  readonly #options: Required<Options>;
  constructor(options: Options) {
    this.#options = { adresse: ADRESSE_DRIVE, essais: 5, attendre: (ms) => new Promise((fini) => setTimeout(fini, ms)), ...options };
  }

  // Une requête GET, réessayée tant que l'erreur est passagère. supportsAllDrives : les fichiers des drives partagés
  // aussi, pas seulement ceux de « Mon Drive »
  async #get(chemin: string, parametres: Record<string, string> = {}): Promise<Response> {
    const url = new URL(`/drive/v3/${chemin}`, this.#options.adresse);
    for (const [cle, valeur] of Object.entries({ supportsAllDrives: "true", ...parametres })) url.searchParams.set(cle, valeur);
    for (let essai = 0; ; essai++) {
      const reponse = await fetch(url, { headers: { authorization: `Bearer ${await this.#options.jeton()}` } });
      if (reponse.ok) return reponse;
      const corps = (await reponse.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
      const erreur = new ErreurDrive(reponse.status, corps?.error?.errors?.[0]?.reason ?? "inconnue", corps?.error?.message ?? reponse.statusText);
      if (!passagere(erreur) || essai >= this.#options.essais) throw erreur;
      await this.#options.attendre(attenteDrive(essai));
    }
  }

  // Les fichiers et sous-dossiers d'un dossier, page par page : l'API en rend au plus 1 000 à la fois, et un
  // nextPageToken tant qu'il en reste
  async *contenuDu(dossier: string): AsyncGenerator<FichierDrive> {
    let page: string | undefined;
    do {
      const reponse = await this.#get("files", {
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
    return (await this.#get(`files/${id}`, { fields: CHAMPS_FICHIER })).json() as Promise<FichierDrive>;
  }

  // Un Google Doc n'a pas de fichier à télécharger : on l'exporte, ici en Markdown, qui garde les titres (le découpage du
  // chapitre 5 s'en sert). L'export est limité à 10 Mo
  async exporter(id: string, format = "text/markdown"): Promise<string> {
    return (await this.#get(`files/${id}/export`, { mimeType: format })).text();
  }

  // Un fichier ordinaire (un PDF) : son contenu, tel quel
  async telecharger(id: string): Promise<Buffer> {
    return Buffer.from(await (await this.#get(`files/${id}`, { alt: "media" })).arrayBuffer());
  }

  // Les droits d'un fichier, page par page (100 au plus par page)
  async droits(id: string): Promise<Permission[]> {
    const droits: Permission[] = [];
    let page: string | undefined;
    do {
      const reponse = await this.#get(`files/${id}/permissions`, {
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
    const lu = (await (await this.#get("changes/startPageToken")).json()) as { startPageToken: string };
    return lu.startPageToken;
  }
}
