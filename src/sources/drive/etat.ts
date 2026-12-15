// Ce que Rhéa sait de Drive entre deux synchronisations (chapitre 16, leçon 2), dans donnees/drive.json : les dossiers
// parcourus, et, pour chaque fichier, sa version et ce qu'on en a fait. C'est ce qui permet de reprendre une
// synchronisation interrompue sans tout refaire, et de ne relire que les fichiers qui ont changé
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Canal } from "./api.ts";

export type Suivi = {
  document: string; // l'identifiant du document dans Rhéa (DRV-…)
  nom: string;
  mimeType: string;
  version: string; // la version Drive lue la dernière fois
  dossier: string; // le dossier Drive qui le contient
  chemin: string | null; // son fichier dans le miroir ; null : non retenu (format, ou droits : refus)
  acces: string | null;
  refus?: string; // pourquoi il n'est pas dans Rhéa
  modifie?: string; // chapitre 16, leçon 6 : sa dernière modification dans Drive (la fraîcheur, dans l'interface)
  lu?: string; // et quand Rhéa l'a lu
};

// Chapitre 16, leçon 6 : le dernier passage sur Drive, pour l'état des synchronisations dans l'interface
export type PassageDrive = { type: "synchroniser" | "suivre"; quand: string; duree_ms: number; ajoutes: number; modifies: number; retires: number; refuses: number; erreurs: number };

export type EtatDrive = {
  dossier: string; // le dossier synchronisé
  jeton: string | null; // leçon 4 : le repère des changements, pris avant la première synchronisation complète
  dossiers: Record<string, { nom: string; parent: string | null }>;
  fichiers: Record<string, Suivi>;
  canal?: Canal; // leçon 4 : le canal de notifications ouvert, s'il y en a un
  dernier?: PassageDrive;
};

export const ETAT_DRIVE = "donnees/drive.json";

export async function lireEtat(dossier: string, fichier = ETAT_DRIVE): Promise<EtatDrive> {
  const lu = await readFile(fichier, "utf8").then((t) => JSON.parse(t) as EtatDrive, (erreur) => {
    if (erreur.code === "ENOENT") return null; // la première fois
    throw erreur;
  });
  if (!lu) return { dossier, jeton: null, dossiers: {}, fichiers: {} };
  // Un autre dossier : l'état ne vaut rien pour celui-ci, et le mélanger effacerait des documents qui ne sont pas les siens
  if (lu.dossier !== dossier) throw new Error(`${fichier} décrit le dossier ${lu.dossier}, pas ${dossier} : déplacez-le avant de synchroniser un autre dossier`);
  return lu;
}

// Après chaque fichier : une synchronisation interrompue reprend où elle s'était arrêtée
export async function enregistrerEtat(etat: EtatDrive, fichier = ETAT_DRIVE) {
  await mkdir(dirname(fichier), { recursive: true });
  await writeFile(`${fichier}.tmp`, JSON.stringify(etat, null, 2));
  await rename(`${fichier}.tmp`, fichier);
}
