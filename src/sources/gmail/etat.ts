// Ce que Rhéa sait de la boîte du service RH entre deux passages (chapitre 16, leçon 5), dans donnees/gmail.json : pour
// chaque fil, la version vue (historyId), le dernier message traité, et ce qu'elle en a fait. Les questions et les
// brouillons y sont aussi, pour l'interface du service RH : ce fichier contient des données personnelles, comme la boîte
// elle-même ; il reste hors de git (donnees/), et chaque fil s'efface quand il quitte le libellé
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type SourceDuBrouillon = { numero: number; document: string; titre: string; lien: string | null };

export type SuiviFil = {
  historyId: string; // la version du fil lue la dernière fois : inchangée, on ne le relit pas
  message: string; // le dernier message du salarié traité
  etat: "brouillon" | "a-la-main" | "repondu";
  le: string; // quand
  sujet?: string;
  matricule?: string; // celui de l'expéditeur, lu dans l'annuaire
  question?: string;
  brouillon?: { id: string; texte: string; sources: SourceDuBrouillon[]; observation?: string };
  raison?: string; // à la main : pourquoi Rhéa n'a rien préparé
  corrige?: boolean; // leçon 7 : le service RH a corrigé le brouillon avant de l'envoyer
};

// Leçon 6 : le dernier passage, pour l'état des synchronisations dans l'interface
export type PassageGmail = { quand: string; duree_ms: number; brouillons: number; aLaMain: number; reportes: number; erreurs: number };

export type EtatGmail = { boite: string | null; fils: Record<string, SuiviFil>; dernier?: PassageGmail };

export const ETAT_GMAIL = "donnees/gmail.json";

export async function lireEtatGmail(fichier = ETAT_GMAIL): Promise<EtatGmail> {
  return readFile(fichier, "utf8").then(
    (t) => JSON.parse(t) as EtatGmail,
    (erreur) => {
      if (erreur.code === "ENOENT") return { boite: null, fils: {} };
      throw erreur;
    },
  );
}

export async function enregistrerEtatGmail(etat: EtatGmail, fichier = ETAT_GMAIL) {
  await mkdir(dirname(fichier), { recursive: true });
  await writeFile(`${fichier}.tmp`, JSON.stringify(etat, null, 2), { mode: 0o600 });
  await rename(`${fichier}.tmp`, fichier);
}
