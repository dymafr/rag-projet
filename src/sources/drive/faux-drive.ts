// Un faux Google Drive (chapitre 16), pour les tests et les démonstrations : un serveur HTTP local qui répond aux mêmes
// adresses que l'API Drive, avec les mêmes formes de réponse (pages, erreurs, changements), sur des fichiers gardés en
// mémoire. On le modifie par ses méthodes (ajouter, modifier, partager, déplacer, supprimer) comme un collègue le ferait
// dans Drive. Il ne fait que ce dont Rhéa se sert : ce n'est pas une copie de Drive, et le code se vérifie aussi contre
// le vrai (leçon 2, au tournage)
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DOSSIER, GOOGLE_DOC, PDF, type FichierDrive, type Permission } from "./api.ts";

type Element = FichierDrive & { contenu?: string | Buffer; droits: Permission[]; visible: boolean };
type Change = { fileId: string; time: string };
// Leçon 4 : le canal de notifications ouvert par changes/watch
type CanalOuvert = { id: string; resourceId: string; adresse: string; secret?: string; numero: number };

export class FauxDrive {
  readonly #elements = new Map<string, Element>();
  readonly #changes: Change[] = [];
  #canal: CanalOuvert | null = null;
  notifications: Promise<unknown>[] = []; // les envois en cours, que les tests attendent
  #numero = 0;
  #serveur?: http.Server;
  pannes = 0; // les prochaines requêtes qui échoueront par un 429, comme un quota dépassé
  taillePage = 1000; // plus petit pour voir la pagination
  requetes = 0;
  droitsLisibles = true; // false : le compte ne voit pas les partages (403), comme un compte qui ne peut pas partager
  quotaDesDroits = false; // true : la liste des partages répond 403 userRateLimitExceeded, un quota dépassé qui dure

  readonly jeton: string; // le seul jeton d'accès accepté
  constructor(jeton = "jeton-de-test") {
    this.jeton = jeton;
  }

  // Un identifiant à la façon de Drive : 33 caractères, lettres, chiffres, - et _
  #id(): string {
    return `1${String(++this.#numero).padStart(4, "0")}${"FauxDriveRheaKalyo_Exemple-ABCDEFGH".slice(0, 28)}`;
  }

  #noter(id: string) {
    const e = this.#elements.get(id)!;
    e.version = String(Number(e.version ?? 0) + 1);
    e.modifiedTime = new Date().toISOString();
    this.#changes.push({ fileId: id, time: e.modifiedTime });
    this.#notifier("change");
  }

  // Prévenir l'adresse du canal, comme Drive : un POST sans corps, les détails sont à lire dans la liste des changements
  #notifier(etat: "sync" | "change") {
    const canal = this.#canal;
    if (!canal) return;
    const envoi = fetch(canal.adresse, {
      method: "POST",
      headers: {
        "x-goog-channel-id": canal.id,
        ...(canal.secret && { "x-goog-channel-token": canal.secret }),
        "x-goog-resource-id": canal.resourceId,
        "x-goog-resource-state": etat,
        "x-goog-message-number": String(canal.numero++),
      },
    }).catch(() => {}); // une adresse qui ne répond pas : Drive réessaie, puis abandonne ; ici, on abandonne
    this.notifications.push(envoi);
  }

  #creer(nom: string, type: string, parent: string | null, contenu?: string | Buffer, droits: Omit<Permission, "id">[] = []): string {
    const id = this.#id();
    const maintenant = new Date().toISOString();
    this.#elements.set(id, {
      id,
      name: nom,
      mimeType: type,
      ...(parent && { parents: [parent] }),
      trashed: false,
      createdTime: maintenant,
      modifiedTime: maintenant,
      version: "0",
      ...(contenu !== undefined && typeof contenu !== "string" && { size: String(contenu.length) }),
      contenu,
      droits: droits.map((d, i) => ({ id: `p${i + 1}`, ...d })),
      visible: true,
    });
    this.#noter(id);
    return id;
  }

  dossier(nom: string, parent: string | null = null, droits: Omit<Permission, "id">[] = []) {
    return this.#creer(nom, DOSSIER, parent, undefined, droits);
  }
  doc(nom: string, parent: string, markdown: string, droits: Omit<Permission, "id">[] = []) {
    return this.#creer(nom, GOOGLE_DOC, parent, markdown, droits);
  }
  pdf(nom: string, parent: string, octets: Buffer, droits: Omit<Permission, "id">[] = []) {
    return this.#creer(nom, PDF, parent, octets, droits);
  }
  autre(nom: string, type: string, parent: string) {
    return this.#creer(nom, type, parent, "");
  }

  modifier(id: string, contenu: string | Buffer) {
    this.#elements.get(id)!.contenu = contenu;
    this.#noter(id);
  }
  renommer(id: string, nom: string) {
    this.#elements.get(id)!.name = nom;
    this.#noter(id);
  }
  proprietes(id: string, proprietes: Record<string, string>) {
    this.#elements.get(id)!.properties = proprietes;
    this.#noter(id);
  }
  partager(id: string, droit: Omit<Permission, "id">) {
    const e = this.#elements.get(id)!;
    e.droits.push({ id: `p${e.droits.length + 1}`, ...droit });
    this.#noter(id);
  }
  retirerPartage(id: string, email: string) {
    const e = this.#elements.get(id)!;
    e.droits = e.droits.filter((d) => d.emailAddress !== email);
    this.#noter(id);
  }
  retirerDomaine(id: string) {
    const e = this.#elements.get(id)!;
    e.droits = e.droits.filter((d) => d.type !== "domain");
    this.#noter(id);
  }
  deplacer(id: string, parent: string) {
    this.#elements.get(id)!.parents = [parent];
    this.#noter(id);
  }
  // À la corbeille : le fichier existe encore, trashed le dit
  supprimer(id: string) {
    this.#elements.get(id)!.trashed = true;
    this.#noter(id);
  }
  // Le compte de Rhéa ne voit plus le fichier (on lui a retiré l'accès) : le changement arrive avec removed
  cacher(id: string) {
    this.#elements.get(id)!.visible = false;
    this.#noter(id);
  }

  // Ce que contient le faux Drive, dans l'ordre de création : pour le désigner par un numéro (npm run drive:faux)
  liste(): { id: string; nom: string; type: string; parent: string | null; etat: string }[] {
    return [...this.#elements.values()].map((e) => ({
      id: e.id,
      nom: e.name,
      type: e.mimeType,
      parent: e.parents?.[0] ?? null,
      etat: !e.visible ? "invisible pour Rhéa" : e.trashed ? "à la corbeille" : `v${e.version}`,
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

  // Une page d'une liste : la position de départ voyage dans le jeton de page, comme un curseur opaque
  #page<T>(liste: T[], jeton: string | null, taille = this.taillePage): { elements: T[]; suivant?: string } {
    const debut = jeton ? Number(jeton.replace("page-", "")) : 0;
    const elements = liste.slice(debut, debut + taille);
    return { elements, ...(debut + taille < liste.length && { suivant: `page-${debut + taille}` }) };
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
    const chemin = url.pathname.replace(/^\/drive\/v3\//, "");
    const vu = (id: string) => {
      const e = this.#elements.get(id);
      return e?.visible ? e : undefined;
    };
    const fiche = ({ contenu: _c, droits: _d, visible: _v, ...fichier }: Element) => fichier;

    if (chemin === "files") {
      const parent = p.get("q")?.match(/^'([^']+)' in parents and trashed = false$/)?.[1];
      if (!parent) return erreur(400, "invalid", "Invalid Value");
      const enfants = [...this.#elements.values()].filter((e) => e.visible && !e.trashed && e.parents?.[0] === parent);
      const { elements, suivant } = this.#page(enfants, p.get("pageToken"), Math.min(Number(p.get("pageSize") ?? 100), this.taillePage));
      return json(200, { files: elements.map(fiche), ...(suivant && { nextPageToken: suivant }) });
    }
    if (chemin === "changes/startPageToken") return json(200, { startPageToken: String(this.#changes.length) });
    if (req.method === "POST" && (chemin === "changes/watch" || chemin === "channels/stop")) {
      let texte = "";
      for await (const morceau of req) texte += morceau;
      const corps = JSON.parse(texte || "{}") as { id?: string; type?: string; address?: string; token?: string; expiration?: string; resourceId?: string };
      if (chemin === "channels/stop") {
        // La référence de channels.stop ne prévoit aucun paramètre (ni supportsAllDrives) : le faux Drive les refuse
        if ([...p.keys()].length > 0) return erreur(400, "invalidParameter", `channels.stop sans paramètre : ${[...p.keys()].join(", ")}`);
        if (this.#canal?.id === corps.id && this.#canal?.resourceId === corps.resourceId) this.#canal = null;
        res.writeHead(204);
        return res.end();
      }
      if (corps.type !== "web_hook" || !corps.id || !corps.address?.startsWith("http")) return erreur(400, "invalid", "Invalid Value");
      this.#canal = { id: corps.id, resourceId: `ressource-${this.#numero}`, adresse: corps.address, secret: corps.token, numero: 1 };
      this.#notifier("sync");
      return json(200, { kind: "api#channel", id: corps.id, resourceId: this.#canal.resourceId, expiration: corps.expiration ?? String(Date.now() + 3_600_000) });
    }
    if (chemin === "changes") {
      const debut = Number(p.get("pageToken"));
      if (!Number.isInteger(debut)) return erreur(400, "invalid", "Invalid Value");
      const fin = Math.min(debut + Math.min(Number(p.get("pageSize") ?? 100), this.taillePage), this.#changes.length);
      const changes = this.#changes.slice(debut, fin).map(({ fileId, time }) => {
        const e = this.#elements.get(fileId)!;
        return e.visible ? { fileId, time, removed: false, file: fiche(e) } : { fileId, time, removed: true };
      });
      return json(200, { changes, ...(fin < this.#changes.length ? { nextPageToken: String(fin) } : { newStartPageToken: String(fin) }) });
    }
    const m = chemin.match(/^files\/([\w-]+)(\/export|\/permissions)?$/);
    const e = m && vu(m[1]);
    if (!m || !e) return erreur(404, "notFound", `File not found: ${m?.[1] ?? chemin}.`);
    if (m[2] === "/permissions") {
      if (!this.droitsLisibles) return erreur(403, "insufficientFilePermissions", `The user does not have sufficient permissions for file ${e.id}.`);
      if (this.quotaDesDroits) return erreur(403, "userRateLimitExceeded", "User Rate Limit Exceeded");
      const { elements, suivant } = this.#page(e.droits, p.get("pageToken"), Math.min(Number(p.get("pageSize") ?? 100), this.taillePage));
      return json(200, { permissions: elements, ...(suivant && { nextPageToken: suivant }) });
    }
    if (m[2] === "/export") {
      if (e.mimeType !== GOOGLE_DOC) return erreur(403, "fileNotExportable", "Export only supports Docs Editors files.");
      if (p.get("mimeType") !== "text/markdown") return erreur(400, "badRequest", "The requested conversion is not supported.");
      res.writeHead(200, { "content-type": "text/markdown" });
      return res.end(e.contenu);
    }
    if (p.get("alt") === "media") {
      if (e.mimeType.startsWith("application/vnd.google-apps.")) return erreur(403, "fileNotDownloadable", "Only files with binary content can be downloaded. Use Export with Docs Editors files.");
      res.writeHead(200, { "content-type": e.mimeType });
      return res.end(e.contenu);
    }
    return json(200, fiche(e));
  }
}
