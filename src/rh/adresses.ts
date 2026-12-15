// Qui écrit au service RH ? (chapitre 16, leçon 5) Un courriel porte l'adresse de son expéditeur, jamais son matricule. On
// cherche le matricule qui correspond à cette adresse dans l'annuaire de Kalyo (la table adresses). Ce lien vient de
// l'entreprise, pas de la personne : écrire « je suis du service RH » dans un courriel ne change pas ses droits. Une
// adresse inconnue ne reçoit rien de la documentation : refus par défaut, comme un matricule inconnu dans l'interface
import type { Base } from "../stockage/base.ts";

export const ADRESSES = "corpus/soldes/adresses.sql";

export async function matriculeDeLAdresse(base: Base, email: string): Promise<string | null> {
  const { rows } = await base.query<{ matricule: string }>("SELECT matricule FROM adresses WHERE email = $1", [email.trim().toLowerCase()]);
  return rows[0]?.matricule ?? null;
}

// Ajouter une adresse à l'annuaire : celle d'un compte de test, pour essayer avec une vraie boîte. Une adresse ne mène qu'à
// un matricule, et un matricule n'a qu'une adresse : la nouvelle remplace l'ancienne
export async function associerAdresse(base: Base, email: string, matricule: string) {
  const adresse = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]+$/.test(adresse)) throw new Error(`adresse invalide : ${email}`);
  const { rows } = await base.query("SELECT 1 FROM salaries WHERE matricule = $1", [matricule]);
  if (rows.length === 0) throw new Error(`matricule inconnu : ${matricule}`);
  await base.query("DELETE FROM adresses WHERE matricule = $1 OR email = $2", [matricule, adresse]);
  await base.query("INSERT INTO adresses (email, matricule) VALUES ($1, $2)", [adresse, matricule]);
}
