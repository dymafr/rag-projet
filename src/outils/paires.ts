// Paires de phrases : ce que l'embedding rapproche, et ce qu'il distingue mal.
// Lancement : npm run paires
import { pipeline } from "@huggingface/transformers";
import { config } from "../config.ts";

if (config.EMBEDDING_PROVIDER !== "transformers") {
  console.error("Cet essai utilise le modèle local : passez EMBEDDING_PROVIDER à transformers.");
  process.exit(1);
}

// Chaque paire : ce qui change d'une phrase à l'autre, puis les deux phrases
const PAIRES: [string, string, string][] = [
  ["un nombre", "Vous pouvez télétravailler deux jours par semaine.", "Vous pouvez télétravailler trois jours par semaine."],
  ["une négation", "J'ai droit au télétravail.", "Je n'ai pas droit au télétravail."],
  ["un code", "Remplissez le formulaire NDF-03.", "Remplissez le formulaire NDF-07."],
  ["une négation", "Le télétravail depuis l'étranger est autorisé.", "Le télétravail depuis l'étranger n'est pas autorisé."],
  ["autres mots", "Puis-je travailler de chez moi ?", "Combien de jours de télétravail ai-je par semaine ?"],
  ["autres mots", "Je pars en vacances trois semaines cet été.", "Avec quel délai dois-je demander mes congés ?"],
];

// Comparer deux phrases est une tâche symétrique : le préfixe « query: » des deux côtés
const extraire = await pipeline("feature-extraction", config.EMBEDDING_MODEL, { dtype: "q8" });
const phrases = PAIRES.flatMap(([, a, b]) => [a, b]);
const tenseur = await extraire(phrases.map((p) => "query: " + p), { pooling: "mean", normalize: true });
const vecteurs: number[][] = tenseur.tolist();

// Des vecteurs de longueur 1 : leur produit scalaire est leur similarité cosinus
const produit = (a: number[], b: number[]) => a.reduce((somme, x, i) => somme + x * b[i], 0);
const lignes = PAIRES.map(([change, a, b], i) => ({ change, a, b, score: produit(vecteurs[2 * i], vecteurs[2 * i + 1]) }));
for (const { score, change, a, b } of lignes.sort((x, y) => y.score - x.score)) {
  console.log(`${score.toFixed(3)}  ${change.padEnd(14)}${a}\n${" ".repeat(21)}${b}`);
}
