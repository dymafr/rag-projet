// Le jeu des questions « au-delà du texte ». Une question relationnelle se répond en suivant des liens
// entre personnes (qui est le manager de qui) ; une question statistique, en calculant sur un tableau (combien, quelle
// moyenne) ; une question globale porte sur tout le corpus (quels textes ont été remplacés). Les questions locales,
// celles que la recherche de Rhéa traite déjà, servent de témoins : elles ne doivent pas régresser. Une
// question visuelle se répond par un document qui n'existe qu'en image, un scan.
// La vérification est mécanique, sans juge : la réponse doit contenir chaque mot attendu (un nom, un nombre) et aucun
// mot interdit. Un mot attendu peut avoir des variantes, séparées par | : « trois|3 ». Une question globale n'a pas de
// réponse courte à vérifier : elle n'est pas notée
import { readFile } from "node:fs/promises";
import { z } from "zod";

export const FAMILLES = ["locale", "relationnelle", "statistique", "visuelle", "globale"] as const;

export const QuestionAuDela = z.strictObject({
  id: z.string().regex(/^[LRSVG]\d+$/),
  famille: z.enum(FAMILLES),
  question: z.string().trim().min(1),
  matricule: z.string().regex(/^K\d{4}$/).optional(), // le salarié connecté, si la question parle de « moi »
  attendu: z.array(z.string().min(1)).optional(),
  interdit: z.array(z.string().min(1)).optional(), // ce que la réponse ne doit pas dire (une donnée qu'il ne peut pas voir)
});
export type QuestionAuDela = z.infer<typeof QuestionAuDela>;

export async function lireJeuAuDela(fichier = "eval/jeu-c12.json"): Promise<QuestionAuDela[]> {
  const resultat = z.array(QuestionAuDela).safeParse(JSON.parse(await readFile(fichier, "utf8")));
  if (!resultat.success) throw new Error(`${fichier} invalide :\n${z.prettifyError(resultat.error)}`);
  return resultat.data;
}

// Les nombres de 2 à 99 en toutes lettres, sans accents : un LLM peut répondre « onze salariés » comme « 11 salariés »
const PETITS = "zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf".split(" ");
const DIZAINES = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
function enLettres(n: number): string {
  if (n < 20) return PETITS[n];
  if (n === 80) return "quatre-vingts";
  const dizaine = Math.floor(n / 10);
  const reste = dizaine === 7 || dizaine === 9 ? n - (dizaine - 1) * 10 : n % 10; // soixante-douze, quatre-vingt-seize
  if (reste === 0) return DIZAINES[dizaine];
  const et = (reste === 1 || reste === 11) && n < 80 ? "et-" : ""; // vingt et un, soixante et onze
  return `${DIZAINES[dizaine]}-${et}${PETITS[reste]}`;
}
// Du plus grand au plus petit : « quatre-vingt-seize » se lit avant « quatre ». « Un » reste en lettres, c'est aussi un
// article. « Neuf » devient toujours 9, même quand il veut dire « nouveau » : c'est une limite
const NOMBRES = new Map<string, string>();
for (let n = 99; n >= 2; n--) NOMBRES.set(enLettres(n), String(n));
// Un nombre seul, avec ou sans traits d'union : ni dans « onzième », ni dans « cent onze » ou « deux mille »
const EN_LETTRES = new RegExp(
  `(?<!\\p{L}-?|cents?[- ]|mille[- ])(?:${[...NOMBRES.keys()].join("|").replaceAll("-", "[- ]")})(?!-?\\p{L}|[- ](?:cent|mille))`,
  "gu",
);

// Sans accents ni majuscules, la virgule décimale comme le point (« 4,3 » et « 4.3 » se valent), et les nombres en
// chiffres. Un nombre attendu doit apparaître seul : « 9 » ne se trouve pas dans « 96 » ni dans « 19 »
const normaliser = (texte: string) =>
  texte
    .normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/(\d),(\d)/g, "$1.$2").replace(/\s+/g, " ")
    .replace(EN_LETTRES, (mots) => NOMBRES.get(mots.replaceAll(" ", "-")) ?? mots);

export function contient(reponse: string, mot: string): boolean {
  const r = normaliser(reponse);
  const m = normaliser(mot);
  if (/^\d+(\.\d+)?$/.test(m)) return new RegExp(`(?<![\\d.])${m.replace(".", "\\.")}(?![\\d]|\\.\\d)`).test(r);
  return r.includes(m);
}

export type Verdict = "réussie" | "manquée" | "non notée";

export function verdict(q: QuestionAuDela, reponse: string): Verdict {
  if (!q.attendu?.length && !q.interdit?.length) return "non notée";
  const attendus = (q.attendu ?? []).every((mot) => mot.split("|").some((variante) => contient(reponse, variante)));
  const interdits = (q.interdit ?? []).some((mot) => contient(reponse, mot));
  return attendus && !interdits ? "réussie" : "manquée";
}
