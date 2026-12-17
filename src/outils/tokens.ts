// Découpage en tokens : ce que le modèle d'embedding lit vraiment d'un texte.
// Lancement : npm run tokens -- "un texte"   ou   npm run tokens -- --fichier corpus/faq/faq-rh.md
import { readFile } from "node:fs/promises";
import { AutoTokenizer } from "@huggingface/transformers";
import { config } from "../config.ts";

if (config.EMBEDDING_PROVIDER !== "transformers") {
  console.error("Cet essai lit le tokenizer du modèle local : passez EMBEDDING_PROVIDER à transformers.");
  process.exit(1);
}

// 1. Le texte : celui de la ligne de commande, ou tout un fichier
const [premier, ...reste] = process.argv.slice(2);
const texte = premier === "--fichier" ? await readFile(reste[0], "utf8") : [premier, ...reste].join(" ");

// 2. Le tokenizer du modèle : son vocabulaire, et la longueur qu'il accepte
const tokenizer = await AutoTokenizer.from_pretrained(config.EMBEDDING_MODEL);
const limite: number = tokenizer.model_max_length;
const tokens = tokenizer.tokenize(texte, { add_special_tokens: true }); // <s> au début, </s> à la fin
console.log(`${tokens.length} tokens (le modèle en lit ${limite} au plus)`);

// 3. Un texte court : chaque token. « ▁ » marque le début d'un mot : on sépare les mots
// par deux espaces, et les morceaux d'un même mot par un point médian.
if (tokens.length <= limite) {
  const special = (t: string) => /^<.+>$/.test(t); // <s> et </s>, ajoutés par le tokenizer
  const separateur = (t: string, avant: string) => (t.startsWith("▁") || special(t) || special(avant) ? "  " : "·");
  console.log(tokens.map((t, i) => (i === 0 ? "" : separateur(t, tokens[i - 1])) + t.replace(/^▁/, "")).join(""));
} else {
  // 4. Un texte trop long : tout ce qui dépasse la limite est ignoré, sans erreur
  const derniers = tokens.slice(limite - 12, limite).join("").replaceAll("▁", " ").trim();
  console.log(`Le modèle s'arrête ici : … ${derniers}`);
  console.log(`Ignorés : ${tokens.length - limite} tokens, ${Math.round((100 * (tokens.length - limite)) / tokens.length)} % du texte`);
}
