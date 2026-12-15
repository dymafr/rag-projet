// Des retours aux cas d'évaluation (chapitre 16, leçon 7). Une question que Rhéa a mal traitée en production vaut plus
// qu'une question inventée : c'est ce que les salariés demandent vraiment. Mais elle n'entre dans le jeu de travail
// qu'avec une réponse de référence et ses documents, écrits et vérifiés par un humain : un retour négatif dit que la
// réponse n'allait pas, pas quelle était la bonne. Jamais dans le jeu caché : ses questions doivent rester inconnues de
// celui qui règle Rhéa (chapitre 14, leçon 5), et celle-ci, il vient de la lire
import { readFile, rename, writeFile } from "node:fs/promises";
import type { Candidat } from "../observabilite/candidats.ts";
import type { Profil } from "../recherche/droits.ts";
import { JEU_CACHE, JEU_DE_TRAVAIL, QuestionProduction, type TypeDeQuestion } from "./production.ts";

// Le salarié fictif qui pose la question dans l'évaluation, selon le profil : jamais la personne qui l'a posée en
// production (elle n'est connue que par un pseudonyme), mais quelqu'un qui a les mêmes droits
export const SALARIE_DU_PROFIL: Record<Profil, string> = { salarie: "K0101", manager: "K0035", rh: "K0005" };

// Ce que décide l'humain qui relit la question
export type Decision = {
  type: TypeDeQuestion;
  reponse?: string; // la réponse de référence, pour une question couverte
  documents: string[];
  passages?: Record<string, 1 | 2>;
  attendu?: string[];
  question?: string; // la question reformulée, si le texte du salarié ne convient pas tel quel
  par: string; // qui a validé
};

// Le prochain identifiant : U001, U002… (U comme utilisateur)
export function prochainIdentifiant(jeu: { id: string }[]): string {
  const numeros = jeu.map((q) => /^U(\d{3})$/.exec(q.id)?.[1]).filter(Boolean).map(Number);
  return `U${String(Math.max(0, ...numeros) + 1).padStart(3, "0")}`;
}

// Le cas, validé par le même schéma que toutes les questions du jeu (une erreur dit quel champ ne va pas)
export function casDuCandidat(candidat: Candidat, decision: Decision, jeu: { id: string }[]): QuestionProduction {
  const profil = (candidat.profil ?? "salarie") as Profil;
  const categorie = decision.type === "hors-corpus" || decision.type === "interdite" ? decision.type : "couverte";
  const cas = QuestionProduction.safeParse({
    id: prochainIdentifiant(jeu),
    question: decision.question ?? candidat.question,
    type: decision.type,
    categorie,
    profil,
    matricule: SALARIE_DU_PROFIL[profil],
    date: candidat.jour,
    ...(decision.reponse && { reponse: decision.reponse }),
    ...(decision.passages && { passages: decision.passages }),
    ...(decision.attendu && { attendu: decision.attendu }),
    documents: decision.documents,
    origine: "retour",
    // D'où vient le cas, et qui l'a validé. Du salarié, le cas ne garde que la question : son commentaire sert au tri, et
    // quitte la file avec elle
    note:
      candidat.origine === "gmail"
        ? `brouillon Gmail corrigé par le service RH le ${candidat.jour} ; validé par ${decision.par}`
        : `retour négatif du ${candidat.jour} (Rhéa : ${candidat.statut ?? "observation effacée"}) ; validé par ${decision.par}`,
  });
  if (!cas.success) throw new Error(`Cas invalide :\n${cas.error.issues.map((i) => `  ${i.path.join(".")} : ${i.message}`).join("\n")}`);
  return cas.data;
}

// Ajouter le cas au jeu de travail, et à lui seul
export async function ajouterAuJeu(cas: QuestionProduction, fichier = JEU_DE_TRAVAIL) {
  if (fichier === JEU_CACHE) throw new Error("Le jeu caché ne reçoit jamais de question venue des retours");
  const jeu = JSON.parse(await readFile(fichier, "utf8")) as { id: string }[];
  if (jeu.some((q) => q.id === cas.id)) throw new Error(`${cas.id} existe déjà dans ${fichier}`);
  await writeFile(`${fichier}.tmp`, `${JSON.stringify([...jeu, cas], null, 2)}\n`);
  await rename(`${fichier}.tmp`, fichier);
}
