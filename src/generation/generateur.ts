// Le générateur choisi dans .env : il reçoit le prompt augmenté et rend la réponse de Rhéa, avec les tokens consommés.
// json : la réponse est demandée en JSON, au format de structure.ts
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { config } from "../config.ts";
import type { Usage } from "../llm.ts";
import { conseilFenetre, conseilOllama, fenetreDOllama, ollama, verifierFenetre } from "../ollama.ts";
import { repondreAvecClaude, streamerAvecClaude } from "./claude.ts";
import { repondreAvecResponses, streamerAvecResponses, type Reglages } from "./openai.ts";
import type { PromptAugmente } from "./prompt.ts";
import type { DemandeJson } from "./structure.ts";

export type Citation = { numero: number; texteCite: string }; // le numéro du passage cité, et le texte qu'il en cite
export type Generation = { texte: string; usage: Usage; citations?: Citation[] }; // citations : avec Claude
export type Generateur = (prompt: PromptAugmente, json?: DemandeJson) => Promise<Generation>;

// En flux (leçon 8) : la réponse arrive en morceaux, puis une fin avec les tokens consommés
export type Morceau = { type: "texte"; texte: string } | { type: "citation"; citation: Citation } | { type: "fin"; usage: Usage };
export type GenerateurEnFlux = (prompt: PromptAugmente, signal?: AbortSignal) => AsyncGenerator<Morceau>;

export const LOCAL: Reglages = { temperature: 0, reasoning: { effort: "none" }, max_output_tokens: 1024 }; // voir openai.ts

// Le conseil d'Ollama (« Ollama est-il lancé ? ») ne vaut que pour une erreur de son API : serveur arrêté, modèle absent.
// Une réponse coupée ou refusée, que signale openai.ts, garde son propre message
// Chapitre 16 : une question trop longue pour la fenêtre de contexte d'Ollama a son propre conseil
export function conseilSiErreurOllama(erreur: Error): never {
  if (erreur instanceof OpenAI.APIError && /context size|context length/i.test(erreur.message)) conseilFenetre(erreur);
  if (erreur instanceof OpenAI.APIError) conseilOllama(erreur);
  throw erreur;
}

// Chapitre 16 : une réponse d'Ollama qui a rempli sa fenêtre de contexte est coupée, même « completed » ; on la refuse
export async function verifierLaFenetreDOllama<T extends { usage: Usage }>(reponse: T, modele = config.LLM_MODEL): Promise<T> {
  verifierFenetre(reponse.usage, await fenetreDOllama(modele));
  return reponse;
}

export function creerGenerateur(): Generateur {
  if (config.LLM_PROVIDER === "openai") {
    const client = new OpenAI(); // lit OPENAI_API_KEY dans l'environnement
    return (prompt, json) => repondreAvecResponses(client, config.LLM_MODEL, prompt, {}, json);
  }
  if (config.LLM_PROVIDER === "ollama") {
    return (prompt, json) => repondreAvecResponses(ollama, config.LLM_MODEL, prompt, LOCAL, json).then((r) => verifierLaFenetreDOllama(r), conseilSiErreurOllama);
  }
  const client = new Anthropic(); // lit ANTHROPIC_API_KEY dans l'environnement
  return (prompt, json) => repondreAvecClaude(client, config.LLM_MODEL, prompt, json);
}

// Avec Ollama, en flux comme en mode simple : le conseil s'ajoute au message d'une erreur de son API
// Chapitre 16 : la fin du flux dit les jetons consommés ; une réponse qui a rempli la fenêtre devient une erreur
async function* avecConseilOllama(flux: AsyncGenerator<Morceau>): AsyncGenerator<Morceau> {
  try {
    for await (const morceau of flux) {
      if (morceau.type === "fin") await verifierLaFenetreDOllama(morceau);
      yield morceau;
    }
  } catch (erreur) {
    conseilSiErreurOllama(erreur as Error);
  }
}

export function creerGenerateurEnFlux(): GenerateurEnFlux {
  if (config.LLM_PROVIDER === "openai") {
    const client = new OpenAI();
    return (prompt, signal) => streamerAvecResponses(client, config.LLM_MODEL, prompt, {}, signal);
  }
  if (config.LLM_PROVIDER === "ollama") {
    return (prompt, signal) => avecConseilOllama(streamerAvecResponses(ollama, config.LLM_MODEL, prompt, LOCAL, signal));
  }
  const client = new Anthropic();
  return (prompt, signal) => streamerAvecClaude(client, config.LLM_MODEL, prompt, signal);
}
