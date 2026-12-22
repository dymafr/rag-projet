// Envoyer un prompt au LLM choisi dans .env (Claude, OpenAI ou Ollama) et lire sa réponse, avec les tokens consommés.
// Le prompt arrive en deux parties : un début qui se répète d'un appel à l'autre (mis en cache quand le fournisseur
// le permet), puis la fin, propre à chaque appel
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { config } from "./config.ts";
import { usageDe } from "./generation/claude.ts";
import { conseilOllama, ollama } from "./ollama.ts";
import { apercu, etape } from "./trace/trace.ts";

// enCache : tokens d'entrée relus dans le cache ; ecritCache : tokens d'entrée écrits dans le cache, facturés
// plus cher que les autres par certains fournisseurs, absent quand le fournisseur ne le dit pas
export type Usage = { entree: number; enCache: number; sortie: number; ecritCache?: number };
export type Llm = (debut: string, fin: string) => Promise<{ texte: string; usage: Usage }>;

const MAX_TOKENS = 1024; // plafond de la sortie (réflexion comprise chez Claude), large pour une ou deux phrases
// Un modèle hébergé qui réfléchit avant de répondre (certains toujours, d'autres par défaut) compte
// sa réflexion dans cette limite. Avec 1 024 tokens, un verdict du juge pouvait ne jamais arriver. La limite ne se paie
// pas : seuls les tokens écrits sont facturés
const MAX_TOKENS_HEBERGE = 16_000;

// effort : la part de réflexion demandée à Claude, à choisir pour chaque usage. Un effort bas suffit pour situer un passage dans
// son document ; juger une réponse ou extraire des filtres garde l'effort par défaut du modèle
export type Effort = "low" | "medium" | "high";

// Claude : le bloc marqué cache_control est gardé quelques minutes ; relu par l'appel suivant, il coûte bien moins cher
function appelAnthropic(modele: string, effort?: Effort): Llm {
  const client = new Anthropic();
  return async (debut, fin) => {
    const reponse = await client.messages.create({
      model: modele,
      max_tokens: MAX_TOKENS_HEBERGE,
      ...(effort && { output_config: { effort } }),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: debut, cache_control: { type: "ephemeral" } },
            { type: "text", text: fin },
          ],
        },
      ],
    });
    // Une réponse coupée par la limite, ou refusée, n'est pas une réponse : mieux vaut une erreur qu'un texte tronqué
    if (reponse.stop_reason === "max_tokens" || reponse.stop_reason === "refusal") throw new Error(`Réponse interrompue : ${reponse.stop_reason}`);
    const texte = reponse.content.flatMap((bloc) => (bloc.type === "text" ? [bloc.text] : [])).join("");
    return { texte, usage: usageDe(reponse.usage) }; // les tokens écrits dans le cache comptés à part (chapitre 14)
  };
}

// OpenAI : mise en cache par défaut, mais les modèles récents n'écrivent d'eux-mêmes que le prompt entier,
// qui change à chaque appel : on marque donc la fin du document, comme cache_control chez Claude
function appelOpenAI(modele: string): Llm {
  const client = new OpenAI();
  return async (debut, fin) => {
    const document = { type: "input_text" as const, text: debut, prompt_cache_breakpoint: { mode: "explicit" as const } };
    const input = [{ role: "user" as const, content: [document] }, { role: "user" as const, content: fin }];
    const reponse = await client.responses.create({ model: modele, input, max_output_tokens: MAX_TOKENS_HEBERGE, store: false }); // sinon OpenAI garde la réponse ; Rhéa n'en a pas besoin
    // Comme chez Claude : une réponse coupée par la limite, ou par le filtre du fournisseur, n'est pas une réponse
    if (reponse.status === "incomplete") throw new Error(`Réponse interrompue : ${reponse.incomplete_details?.reason ?? "incomplète"}`);
    const usage = reponse.usage;
    const ecrits = usage?.input_tokens_details?.cache_write_tokens; // tokens écrits dans le cache, facturés à part
    return {
      texte: reponse.output_text,
      usage: {
        entree: usage?.input_tokens ?? 0,
        enCache: usage?.input_tokens_details?.cached_tokens ?? 0,
        sortie: usage?.output_tokens ?? 0,
        ...(ecrits !== undefined && { ecritCache: ecrits }),
      },
    };
  };
}

// Ollama : le modèle tourne en local, sans coût par token. Comme pour les réponses de Rhéa (generateur.ts), température 0
// et pas de réflexion préalable (reasoning_effort "none" : gemma4:e4b réfléchit sinon avant de répondre) : c'est plus
// rapide, et la même question reçoit presque toujours la même réponse, ce qu'on attend d'un juge
function appelOllama(modele: string): Llm {
  return async (debut, fin) => {
    const reponse = await ollama.chat.completions
      .create({
        model: modele,
        messages: [{ role: "user", content: `${debut}\n\n${fin}` }],
        max_completion_tokens: MAX_TOKENS,
        temperature: 0,
        reasoning_effort: "none",
      })
      .catch(conseilOllama);
    return {
      texte: reponse.choices[0]?.message.content ?? "",
      usage: { entree: reponse.usage?.prompt_tokens ?? 0, enCache: 0, sortie: reponse.usage?.completion_tokens ?? 0 },
    };
  };
}

const APPELS = { anthropic: appelAnthropic, openai: appelOpenAI, ollama: appelOllama };

// modele : celui de .env par défaut ; le juge d'évaluation peut en prendre un autre, et (chapitre 14) chez un autre
// fournisseur. Chaque appel se note dans la trace de la question en cours, s'il y en a une (trace.ts), avec ses tokens
export function creerLlm(modele = config.LLM_MODEL, fournisseur = config.LLM_PROVIDER, effort?: Effort): Llm {
  const appeler = APPELS[fournisseur](modele, effort);
  const quel = { fournisseur, modele };
  return (debut, fin) =>
    etape("appel-llm", "Appel au LLM", () => appeler(debut, fin), ({ texte, usage }) => ({
      resume: `${usage.entree} tokens en entrée, ${usage.sortie} en sortie`,
      usage,
      modele: quel,
      details: { consigne: apercu(debut, 6000), message: apercu(fin, 6000), reponse: apercu(texte, 6000) },
    }));
}
