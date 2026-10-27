// Les droits de Drive deviennent ceux de Rhéa (chapitre 16, leçon 3). Dans Drive, un fichier est partagé avec des
// personnes, des groupes, tout un domaine, ou n'importe qui ayant le lien. Dans Rhéa, un document a un niveau d'accès
// (tous, manager ou rh, chapitre 13), que la recherche et la sécurité par ligne font respecter. La traduction suit une
// règle : Rhéa ne montre jamais un document à quelqu'un que Drive ne laisserait pas le lire. Quand aucun niveau ne
// respecte cette règle, le document reste hors de Rhéa : le refus par défaut
import type { Metadonnees } from "../../ingestion/metadonnees.ts";
import { NIVEAUX, PROFILS, type Profil } from "../../recherche/droits.ts";
import { ErreurDrive, passagere, type ClientDrive, type Permission } from "./api.ts";
import type { Acces } from "./synchroniser.ts";

// Qui est qui chez Kalyo : le domaine de l'entreprise, et le groupe de chaque profil (config/drive.json). Un compte
// gmail.com n'a pas de domaine : ses groupes sont des Google Groupes (…@googlegroups.com)
export type Annuaire = { domaine?: string; groupes: Record<Profil, string> };

// Les profils de Rhéa que ce droit laisse lire le fichier. Tout rôle permet de lire, du lecteur au propriétaire.
// Une personne seule ne donne aucun profil : Rhéa ne sait pas montrer un document à une personne, seulement à un profil
export function profilsDu(droit: Permission, annuaire: Annuaire): Profil[] {
  if (droit.deleted) return [];
  const email = droit.emailAddress?.toLowerCase();
  if (droit.type === "anyone") return [...PROFILS]; // n'importe qui ayant le lien : les salariés aussi
  if (droit.type === "domain") return annuaire.domaine && droit.domain?.toLowerCase() === annuaire.domaine.toLowerCase() ? [...PROFILS] : [];
  if (droit.type === "group") return PROFILS.filter((profil) => annuaire.groupes[profil].toLowerCase() === email).flatMap((profil) => (profil === "salarie" ? [...PROFILS] : [profil]));
  return [];
}

// Le niveau le plus ouvert dont tous les lecteurs dans Rhéa peuvent lire le fichier dans Drive. Le niveau manager, par
// exemple, s'ouvre aux managers et au service RH (NIVEAUX) : il faut que Drive les laisse lire tous les deux
export function niveauDesDroits(droits: Permission[], annuaire: Annuaire): { niveau: Metadonnees["acces"] } | { refus: string } {
  // Les partages avec des personnes, ou avec un autre domaine, ne comptent pas : ils ne rendent jamais un document plus
  // ouvert dans Rhéa. Ces personnes le liront dans Rhéa si leur profil le permet, sinon dans Drive
  const lecteurs = new Set(droits.flatMap((d) => profilsDu(d, annuaire)));
  for (const niveau of ["tous", "manager", "rh"] as const) {
    const profils = PROFILS.filter((profil) => NIVEAUX[profil].includes(niveau)); // ceux qui liront ce niveau dans Rhéa
    if (profils.every((profil) => lecteurs.has(profil))) return { niveau };
  }
  if (lecteurs.size === 0) return { refus: "partagé avec aucun groupe de Kalyo" };
  return { refus: `lu dans Drive par ${[...lecteurs].join(", ")} seulement : aucun niveau de Rhéa ne correspond` };
}

// L'accès d'un fichier, lu dans Drive. Un droit illisible (le compte de service ne voit pas les partages) est un refus,
// jamais une ouverture : on ne devine pas qui a le droit de lire. Un 403 de quota, passager, n'est pas un refus : il
// remonte, comme pendant la copie, sinon un quota dépassé sortirait du miroir tous les documents relus
export function accesParLesDroits(client: ClientDrive, annuaire: Annuaire): Acces {
  return async (fichier) => {
    let droits: Permission[];
    try {
      droits = await client.droits(fichier.id);
    } catch (erreur) {
      if (erreur instanceof ErreurDrive && (erreur.statut === 403 || erreur.statut === 404) && !passagere(erreur)) return { refus: `droits illisibles (${erreur.raison})` };
      throw erreur;
    }
    return niveauDesDroits(droits, annuaire);
  };
}
