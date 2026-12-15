// Rhéa vue d'un autre programme (chapitre 16, leçon 5) : la préparation des brouillons Gmail ne contient pas une seconde
// Rhéa. Elle pose la question au serveur du chapitre 14 (POST /ask), comme l'interface web, et profite de tout ce qu'il
// fait déjà : droits du salarié, citations vérifiées, limite de charge, cache, observation de chaque question. Le
// programme vérifie qui écrit (l'annuaire), puis transmet le matricule (X-Matricule) : le serveur ne doit donc être
// joignable que par lui, l'interface et le proxy, jamais depuis l'extérieur
import type { Echange } from "../recherche/conversation.ts";

// Une source citée : le passage (POL-TT-02#3), son document, et le titre de sa section
export type Source = { id: string; document: string; titre: string };
// degradee : aucun LLM n'a répondu, le texte n'est qu'un message d'excuse et des passages (chapitre 15, leçon 3)
export type Reponse = { texte: string; sources: Source[]; observation?: string; degradee: boolean };

// Rhéa a reçu la question mais n'a pas pu y répondre (événement erreur du flux, ou un refus 4xx) : une erreur de cette
// question, pas du serveur. Chapitre 16 : la préparation des brouillons la note et passe au fil suivant
export class ErreurDeRhea extends Error {}

// Ce dont un programme a besoin de Rhéa : poser une question (avec la demande d'accord avant une action), confirmer, noter
export type Rhea = {
  poser: (matricule: string, question: string, historique: Echange[], confirmer: (id: string, action: string) => void) => Promise<Reponse>;
  confirmer: (matricule: string, id: string, accord: boolean) => Promise<boolean>;
  noter: (matricule: string, observation: string, note: 1 | -1, commentaire: string | null) => Promise<boolean>;
};

// Un flux Server-Sent Events, événement par événement : des lignes « event: » et « data: », puis une ligne vide ; les
// lignes « : » sont les battements de cœur du serveur
export async function* evenements(corps: ReadableStream<Uint8Array>): AsyncGenerator<{ nom: string; donnees: any }> {
  const decodeur = new TextDecoder();
  let tampon = "";
  for await (const morceau of corps) {
    tampon += decodeur.decode(morceau, { stream: true }); // un caractère coupé entre deux morceaux attend la suite
    let fin: number;
    while ((fin = tampon.indexOf("\n\n")) >= 0) {
      const lignes = tampon.slice(0, fin).split("\n");
      tampon = tampon.slice(fin + 2);
      const nom = lignes.find((l) => l.startsWith("event:"))?.slice(6).trim() ?? "message";
      const donnees = lignes.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
      if (donnees.length > 0) yield { nom, donnees: JSON.parse(donnees.join("\n")) };
    }
  }
}

export function rheaParHttp(adresse: string): Rhea {
  const envoyer = (chemin: string, matricule: string, corps: object) =>
    fetch(new URL(chemin, adresse), { method: "POST", headers: { "Content-Type": "application/json", "X-Matricule": matricule }, body: JSON.stringify(corps) });
  return {
    async poser(matricule, question, historique, confirmer) {
      const reponse = await envoyer("/ask", matricule, { question, historique });
      if (!reponse.ok || !reponse.body) {
        const { erreur } = (await reponse.json().catch(() => ({}))) as { erreur?: string };
        const message = erreur ?? `Rhéa a répondu ${reponse.status}`;
        throw reponse.status >= 400 && reponse.status < 500 ? new ErreurDeRhea(message) : new Error(message);
      }
      const lue: Reponse = { texte: "", sources: [], degradee: false };
      for await (const { nom, donnees } of evenements(reponse.body)) {
        if (nom === "texte") lue.texte = donnees.texte; // le texte complet, pas un morceau
        else if (nom === "sources") lue.sources = donnees.citees.map(({ id, document, titre }: Source) => ({ id, document, titre }));
        else if (nom === "confirmation") confirmer(donnees.id, donnees.action);
        else if (nom === "fin") Object.assign(lue, { observation: donnees.observation, degradee: donnees.degrade === true });
        else if (nom === "erreur") throw new ErreurDeRhea(donnees.message);
      }
      return lue;
    },
    async confirmer(matricule, id, accord) {
      return (await envoyer("/ask/confirmation", matricule, { id, accord })).ok;
    },
    async noter(matricule, observation, note, commentaire) {
      return (await envoyer("/retours", matricule, { observation, note, ...(commentaire && { commentaire }) })).ok;
    },
  };
}
