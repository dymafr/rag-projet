// Les questions candidates (chapitre 16, leçon 7) : ce qu'un retour négatif peut devenir. Une observation ne garde jamais
// le texte de la question (chapitre 15, leçon 2) ; pour en faire un cas d'évaluation, il le faut. On ne le garde donc que
// si le salarié l'accepte, au moment où il dit dans l'interface que la réponse n'allait pas, et sous pseudonyme : secrets
// caviardés, noms et matricules masqués (fait par l'appelant). Deuxième origine : un brouillon Gmail que le service RH a
// corrigé avant de l'envoyer. La question avait été écrite au service RH, pour qu'il y réponde ; la réponse envoyée par
// l'humain est la meilleure piste pour la réponse de référence. Masquée de la même façon. Une question candidate attend
// qu'un humain décide : la retenir (elle devient un cas du jeu de travail) ou l'écarter. Dans les deux cas, elle quitte la
// table. Sans décision, elle part au bout de trois mois : une file qu'on ne trie pas ne doit pas devenir un registre
import type { Base } from "../stockage/base.ts";

export const SCHEMA_CANDIDATS = `
CREATE TABLE IF NOT EXISTS candidats (
  id serial PRIMARY KEY,
  horodatage timestamptz NOT NULL DEFAULT now(),
  observation uuid UNIQUE REFERENCES observations ON DELETE SET NULL,
  question text NOT NULL,
  commentaire text,
  origine text NOT NULL DEFAULT 'interface' CHECK (origine IN ('interface', 'gmail')),
  proposee text,
  envoyee text
)`;

// proposee et envoyee : pour un brouillon Gmail corrigé, la réponse de Rhéa et celle que l'humain a envoyée
export async function creerCandidats(base: Base) {
  await base.query(SCHEMA_CANDIDATS);
}

// Proposer une question. Comme pour un retour, seul celui qui l'a posée le peut ; la proposer une seconde fois la remplace
export async function proposer(base: Base, observation: string, pseudonyme: string, question: string, commentaire: string | null): Promise<boolean> {
  const { rows } = await base.query<{ id: number }>(
    `INSERT INTO candidats (observation, question, commentaire)
     SELECT id, $3, $4 FROM observations WHERE id = $1 AND pseudonyme = $2
     ON CONFLICT (observation) DO UPDATE SET question = EXCLUDED.question, commentaire = EXCLUDED.commentaire, horodatage = now()
     RETURNING id`,
    [observation, pseudonyme, question, commentaire],
  );
  return rows.length > 0;
}

// Retirer son accord (RGPD, article 7.3) : un avis qui arrive sans la question (case décochée, ou pouce levé ensuite) la
// retire de la file, si elle y attend encore. Seulement une question de l'interface, et seulement par celui qui l'a posée
export async function retirer(base: Base, observation: string, pseudonyme: string): Promise<boolean> {
  const { rows } = await base.query(
    `DELETE FROM candidats c USING observations o
     WHERE c.observation = o.id AND o.id = $1 AND o.pseudonyme = $2 AND c.origine = 'interface'
     RETURNING c.id`,
    [observation, pseudonyme],
  );
  return rows.length > 0;
}

// Un brouillon Gmail corrigé avant l'envoi (src/sources/gmail/preparer.ts) : la question, la réponse de Rhéa, celle envoyée.
// Un même fil corrigé deux fois remplace la première ; sans observation (effacée, ou le serveur ne l'a pas rendue), il entre quand même
export async function proposerUneCorrection(base: Base, c: { observation: string | null; question: string; proposee: string; envoyee: string }): Promise<number> {
  const valeurs = [c.question, c.proposee, c.envoyee];
  const { rows } = c.observation
    ? await base.query<{ id: number }>(
        `INSERT INTO candidats (observation, question, origine, proposee, envoyee)
         SELECT id, $2, 'gmail', $3, $4 FROM observations WHERE id = $1
         ON CONFLICT (observation) DO UPDATE SET question = EXCLUDED.question, proposee = EXCLUDED.proposee, envoyee = EXCLUDED.envoyee, horodatage = now()
         RETURNING id`,
        [c.observation, ...valeurs],
      )
    : { rows: [] };
  if (rows.length > 0) return rows[0].id;
  const ajoute = await base.query<{ id: number }>("INSERT INTO candidats (question, origine, proposee, envoyee) VALUES ($1, 'gmail', $2, $3) RETURNING id", valeurs);
  return ajoute.rows[0].id;
}

// Une question à trier, avec ce que l'observation en dit : qui l'a posée (le profil, pas la personne), ce que Rhéa a fait
export type Candidat = {
  id: number;
  jour: string;
  question: string;
  commentaire: string | null;
  origine: "interface" | "gmail";
  proposee: string | null;
  envoyee: string | null;
  profil: string | null;
  statut: string | null; // citee, sans-source, degradee, erreur
  citees: string[];
  meilleur_score: number | null;
};

const LIRE = `SELECT c.id, to_char(c.horodatage, 'YYYY-MM-DD') AS jour, c.question, c.commentaire, c.origine, c.proposee, c.envoyee, o.profil, o.statut,
  coalesce(o.citees, '{}') AS citees, o.meilleur_score
  FROM candidats c LEFT JOIN observations o ON o.id = c.observation`;

export async function aTrier(base: Base): Promise<Candidat[]> {
  return (await base.query<Candidat>(`${LIRE} ORDER BY c.id`)).rows;
}

// Décider : la question quitte la table, et on la rend pour en faire un cas (ou rien, si elle est écartée)
export async function decider(base: Base, id: number): Promise<Candidat | null> {
  const { rows } = await base.query<Candidat>(`WITH lu AS (${LIRE} WHERE c.id = $1), efface AS (DELETE FROM candidats WHERE id = $1) SELECT * FROM lu`, [id]);
  return rows[0] ?? null;
}

export async function purgerCandidats(base: Base, jours = 92): Promise<number> {
  const { rows } = await base.query("DELETE FROM candidats WHERE horodatage < now() - make_interval(days => $1) RETURNING id", [jours]);
  return rows.length;
}
