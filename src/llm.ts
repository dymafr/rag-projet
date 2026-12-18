// Envoyer un prompt au LLM choisi dans .env (Claude, OpenAI ou Ollama) et lire sa réponse, avec les tokens consommés.
// Le prompt arrive en deux parties : un début qui se répète d'un appel à l'autre (mis en cache quand le fournisseur
// le permet), puis la fin, propre à chaque appel
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { config } from "./config.ts";
import { conseilOllama, ollama } from "./ollama.ts";

export type Usage = { entree: number; enCache: number; sortie: number }; // enCache : tokens d'entrée relus dans le cache
export type Llm = (debut: string, fin: string) => Promise<{ texte: string; usage: Usage }>;

const MAX_TOKENS = 1024; // plafond de la sortie (réflexion comprise chez Claude), large pour une ou deux phrases

// Claude : le bloc marqué cache_control est gardé quelques minutes ; relu par l'appel suivant, il coûte bien moins cher
function appelAnthropic(): Llm {
  const client = new Anthropic();
  return async (debut, fin) => {
    const reponse = await client.messages.create({
      model: config.LLM_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: "low" }, // la réflexion des derniers modèles compte dans max_tokens : peu d'effort pour une phrase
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
    const texte = reponse.content.flatMap((bloc) => (bloc.type === "text" ? [bloc.text] : [])).join("");
    const { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } = reponse.usage;
    const enCache = cache_read_input_tokens ?? 0;
    return { texte, usage: { entree: input_tokens + (cache_creation_input_tokens ?? 0) + enCache, enCache, sortie: output_tokens } };
  };
}

// OpenAI : mise en cache par défaut, mais les modèles récents n'écrivent d'eux-mêmes que le prompt entier,
// qui change à chaque appel : on marque donc la fin du document, comme cache_control chez Claude
function appelOpenAI(): Llm {
  const client = new OpenAI();
  return async (debut, fin) => {
    const document = { type: "input_text" as const, text: debut, prompt_cache_breakpoint: { mode: "explicit" as const } };
    const input = [{ role: "user" as const, content: [document] }, { role: "user" as const, content: fin }];
    const reponse = await client.responses.create({ model: config.LLM_MODEL, input, max_output_tokens: MAX_TOKENS });
    const usage = reponse.usage;
    return {
      texte: reponse.output_text,
      usage: { entree: usage?.input_tokens ?? 0, enCache: usage?.input_tokens_details?.cached_tokens ?? 0, sortie: usage?.output_tokens ?? 0 },
    };
  };
}

// Ollama : le modèle tourne en local, sans coût par token. Sans consigne, gemma4:e4b réfléchit avant de répondre ;
// reasoning_effort "none" l'en dispense : une ou deux phrases de contexte n'en ont pas besoin
function appelOllama(): Llm {
  return async (debut, fin) => {
    const reponse = await ollama.chat.completions
      .create({
        model: config.LLM_MODEL,
        messages: [{ role: "user", content: `${debut}\n\n${fin}` }],
        max_completion_tokens: MAX_TOKENS,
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

export const creerLlm = (): Llm => APPELS[config.LLM_PROVIDER]();
