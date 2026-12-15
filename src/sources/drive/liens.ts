// Le lien Drive d'un document de Rhéa (chapitre 16, leçon 5) : un document venu de Drive (DRV-…) s'ouvre dans Drive, là
// où il vit et où ses droits s'appliquent. Le lien ne donne aucun accès : Drive vérifie que celui qui clique peut lire le
// fichier. L'état de la synchronisation (donnees/drive.json) dit quel fichier Drive correspond à quel document
import { GOOGLE_DOC } from "./api.ts";
import type { EtatDrive } from "./etat.ts";

export const lienDuFichier = (id: string, mimeType: string) =>
  mimeType === GOOGLE_DOC ? `https://docs.google.com/document/d/${id}/edit` : `https://drive.google.com/file/d/${id}/view`;

// document → lien, pour les documents que Rhéa a pris dans Drive ; null pour les autres (le corpus local)
export function liensDrive(etat: EtatDrive | null): (document: string) => string | null {
  const parDocument = new Map<string, string>();
  for (const [id, suivi] of Object.entries(etat?.fichiers ?? {})) if (suivi.chemin) parDocument.set(suivi.document, lienDuFichier(id, suivi.mimeType));
  return (document) => parDocument.get(document) ?? null;
}
