// Lire et écrire des courriels (chapitre 16, leçon 5). Lire : les en-têtes d'un message, son texte (la partie text/plain,
// sinon le HTML sans balises), sans la citation du message précédent. Écrire : une réponse au format RFC 2822, avec les
// en-têtes qui la rangent dans le même fil (In-Reply-To, References, même sujet), encodée en base64url pour l'API
import type { Message, Partie } from "./api.ts";

export const enTete = (message: Message, nom: string) =>
  message.payload?.headers?.find((h) => h.name.toLowerCase() === nom.toLowerCase())?.value ?? "";

// « Morgane Moreau <morgane.moreau@kalyo.example> » : l'adresse seule, en minuscules, et le nom affiché
export function expediteur(message: Message): { email: string; nom: string } {
  const brut = enTete(message, "From");
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(brut);
  return m ? { nom: m[1].trim(), email: m[2].trim().toLowerCase() } : { nom: "", email: brut.trim().toLowerCase() };
}

const decoder = (data: string) => Buffer.from(data, "base64url").toString("utf8");

// Le texte d'un message : la première partie text/plain, en descendant dans les parties imbriquées ; à défaut, le HTML
// sans ses balises. Une pièce jointe (filename) n'est jamais lue : Rhéa répond au texte, pas aux fichiers
export function texteDu(message: Message): string {
  const parties: Partie[] = [];
  const parcourir = (p: Partie | undefined) => {
    if (!p) return;
    parties.push(p);
    p.parts?.forEach(parcourir);
  };
  parcourir(message.payload);
  const lisible = (type: string) => parties.find((p) => p.mimeType === type && !p.filename && p.body?.data);
  const brut = lisible("text/plain");
  if (brut) return decoder(brut.body!.data!);
  const html = lisible("text/html");
  if (!html) return "";
  return decoder(html.body!.data!)
    .replace(/<(br|\/p|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// Sans la citation du message précédent : les lignes en « > », et tout ce qui suit « Le … a écrit : » (ou « On … wrote: »)
export function sansCitation(texte: string): string {
  const lignes = texte.replace(/\r\n/g, "\n").split("\n");
  const fin = lignes.findIndex((l) => /^\s*(Le .+ a écrit\s*:|On .+ wrote:)\s*$/.test(l));
  return (fin >= 0 ? lignes.slice(0, fin) : lignes)
    .filter((l) => !l.startsWith(">"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// La question posée à Rhéa : le sujet, puis le texte du message, sans citation ; POST /ask en accepte 1 000 caractères
export function questionDu(message: Message, max = 1000): string {
  const sujet = enTete(message, "Subject").replace(/^((re|tr|fwd?)\s*:\s*)+/i, "").trim();
  const corps = sansCitation(texteDu(message));
  const question = corps.toLowerCase().includes(sujet.toLowerCase()) || !sujet ? corps : `${sujet}\n\n${corps}`;
  return question.length <= max ? question : `${question.slice(0, max - 1)}…`;
}

// Un en-tête qui contient autre chose que de l'ASCII (un sujet accentué) s'encode en « mot encodé » (RFC 2047)
export const motEncode = (texte: string) => (/^[\x20-\x7e]*$/.test(texte) ? texte : `=?UTF-8?B?${Buffer.from(texte, "utf8").toString("base64")}?=`);

export type Reponse = { a: string; sujet: string; enReponseA: string; references: string; texte: string };

// La réponse à un message, dans son fil : à son expéditeur, « Re: » et le même sujet, In-Reply-To son Message-ID, et
// References la chaîne du fil suivie de ce Message-ID. Gmail ajoute l'expéditeur (la boîte) lui-même
export function reponseA(message: Message, texte: string): Reponse {
  const sujet = enTete(message, "Subject");
  const id = enTete(message, "Message-ID");
  return {
    a: enTete(message, "Reply-To") || enTete(message, "From"),
    sujet: /^re\s*:/i.test(sujet) ? sujet : `Re: ${sujet}`,
    enReponseA: id,
    references: [enTete(message, "References"), id].filter(Boolean).join(" "),
    texte,
  };
}

// Le message au format RFC 2822, en base64url : ce que drafts.create attend dans raw. Le texte en UTF-8, encodé en base64,
// en lignes de 76 caractères : il passe tel quel, accents et symboles compris
// entetes : ceux d'un message entier, pour un courriel inséré dans la boîte (From, Date, Message-ID ; exemples.ts)
export function enRaw(r: Reponse, entetes: Record<string, string> = {}): string {
  const corps = Buffer.from(r.texte.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  const lignes = [
    ...Object.entries(entetes).map(([nom, valeur]) => `${nom}: ${valeur}`),
    `To: ${r.a}`,
    `Subject: ${motEncode(r.sujet)}`,
    ...(r.enReponseA ? [`In-Reply-To: ${r.enReponseA}`, `References: ${r.references}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    corps,
  ];
  return Buffer.from(lignes.join("\r\n"), "utf8").toString("base64url");
}

// L'inverse, pour les tests et le faux Gmail : les en-têtes et le texte d'un message raw
export function lireRaw(raw: string): { entetes: Record<string, string>; texte: string } {
  const brut = Buffer.from(raw, "base64url").toString("utf8");
  const [tete, ...reste] = brut.split("\r\n\r\n");
  const entetes = Object.fromEntries(
    tete.split("\r\n").map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()];
    }),
  );
  const decoderMot = (v: string) => v.replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b64: string) => Buffer.from(b64, "base64").toString("utf8"));
  for (const cle of Object.keys(entetes)) entetes[cle] = decoderMot(entetes[cle]);
  const corps = reste.join("\r\n\r\n");
  const texte = /base64/i.test(entetes["content-transfer-encoding"] ?? "") ? Buffer.from(corps.replace(/\r\n/g, ""), "base64").toString("utf8") : corps;
  return { entetes, texte: texte.replace(/\r\n/g, "\n") };
}
