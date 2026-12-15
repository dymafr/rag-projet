// Client pour Ollama : le serveur local expose une API compatible avec celle d'OpenAI, sous /v1
import OpenAI from "openai";
import { config } from "./config.ts";

export const ollama = new OpenAI({
  baseURL: `${config.OLLAMA_BASE_URL}/v1`,
  apiKey: "ollama", // Ollama ignore la clé, mais le SDK en exige une
});

// Un échec vient presque toujours d'un serveur arrêté ou d'un modèle pas encore téléchargé. Chapitre 15, leçon 3 : l'erreur
// garde son statut HTTP et sa cause, pour qu'une surcharge d'Ollama (503) se distingue d'un bogue (charge/disjoncteur.ts)
export function conseilOllama(erreur: Error): never {
  const conseil = new Error(`${erreur.message} (Ollama est-il lancé ? Le modèle est-il téléchargé avec ollama pull ?)`, { cause: erreur });
  throw Object.assign(conseil, { status: (erreur as { status?: number }).status });
}

// La fenêtre de contexte d'Ollama (chapitre 16) : le nombre de jetons, question et réponse comprises, que le modèle chargé
// peut tenir. Ollama la fixe au lancement du serveur : OLLAMA_CONTEXT_LENGTH, sinon 4 096 jetons sur une carte graphique de
// moins de 24 Gio. L'API compatible OpenAI ne permet pas de la changer par requête (num_ctx y est ignoré, mesuré le
// 15/12/2026 avec Ollama 0.40.22). Une requête plus longue que la fenêtre est refusée (400) ; une question qui tient mais
// dont la réponse déborde est coupée en plein mot, avec un statut « completed ». Les consignes et les outils de l'agent
// prennent déjà près de 3 000 jetons, les passages trouvés 1 500 de plus : 4 096 ne suffisent pas
export const FENETRE_CONSEILLEE = 32_768;
const CONSEIL_FENETRE = `relancez Ollama avec une fenêtre plus grande : OLLAMA_CONTEXT_LENGTH=${FENETRE_CONSEILLEE} ollama serve (ou le réglage « Context length » de l'application Ollama)`;

export class FenetreDepassee extends Error {}

// La fenêtre du modèle chargé, lue dans /api/ps (Ollama la donne pour chaque modèle en mémoire), gardée une minute
const fenetres = new Map<string, { fenetre: number; lue: number }>();
let averti = false;
export async function fenetreDOllama(modele: string, adresse = config.OLLAMA_BASE_URL): Promise<number | null> {
  const connue = fenetres.get(modele);
  if (connue && Date.now() - connue.lue < 60_000) return connue.fenetre;
  try {
    const reponse = await fetch(new URL("/api/ps", adresse), { signal: AbortSignal.timeout(2000) });
    const { models = [] } = (await reponse.json()) as { models?: { name: string; model: string; context_length?: number }[] };
    const nom = modele.includes(":") ? modele : `${modele}:latest`; // Ollama liste « gemma4 » sous « gemma4:latest »
    const charge = models.find((m) => m.name === nom || m.model === nom);
    if (!charge?.context_length) return null;
    fenetres.set(modele, { fenetre: charge.context_length, lue: Date.now() });
    if (charge.context_length < FENETRE_CONSEILLEE && !averti) {
      averti = true;
      console.warn(`Ollama tourne avec une fenêtre de ${charge.context_length} jetons : les réponses longues seront refusées ou coupées ; ${CONSEIL_FENETRE}`);
    }
    return charge.context_length;
  } catch {
    return null; // Ollama ne répond pas sur /api/ps : on ne bloque pas la réponse pour autant
  }
}

// Une réponse d'Ollama qui a rempli la fenêtre est coupée, même avec le statut « completed » : la question et la réponse
// ensemble atteignent sa taille. Une marge de quelques jetons, pour les jetons de structure qu'Ollama compte à part
export function verifierFenetre(usage: { entree: number; sortie: number }, fenetre: number | null) {
  if (fenetre !== null && usage.entree + usage.sortie >= fenetre - 16) {
    throw new FenetreDepassee(`Réponse coupée : la fenêtre de contexte d'Ollama est pleine (${usage.entree} jetons de question et ${usage.sortie} de réponse pour ${fenetre}) ; ${CONSEIL_FENETRE}`);
  }
}

// Le refus d'Ollama pour une question plus longue que sa fenêtre (400 « exceeds the available context size »)
export function conseilFenetre(erreur: Error): never {
  throw Object.assign(new FenetreDepassee(`${erreur.message} : ${CONSEIL_FENETRE}`, { cause: erreur }), { status: (erreur as { status?: number }).status });
}
