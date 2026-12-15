// Ce que l'interface montre des sources de Rhéa (chapitre 16, leçon 6) : le dossier Drive synchronisé (chaque fichier, son
// niveau d'accès, sa fraîcheur, son lien), le dernier passage sur Drive et sur la boîte RH, et les tâches planifiées du
// travailleur. Les fichiers que le salarié connecté ne peut pas lire n'y sont pas, comme dans la recherche ; ceux que Rhéa a
// écartés (droits, format) ne se voient qu'avec le profil rh : leur nom même peut en dire trop. Les brouillons Gmail, eux,
// sont réservés au service RH : ce sont des questions de salariés et les réponses qu'on va leur envoyer
import { readFile } from "node:fs/promises";
import { NIVEAUX, type Profil } from "../recherche/droits.ts";
import type { Base } from "../stockage/base.ts";
import { ETAT_DRIVE, type EtatDrive, type PassageDrive } from "../sources/drive/etat.ts";
import { lienDuFichier } from "../sources/drive/liens.ts";
import { ETAT_GMAIL, type EtatGmail, type PassageGmail, type SuiviFil } from "../sources/gmail/etat.ts";

export type FichierDeLaSource = {
  document: string;
  nom: string;
  acces: string | null; // null : écarté
  refus: string | null;
  version: string;
  modifie: string | null; // dans Drive
  lu: string | null; // par Rhéa
  lien: string;
};

// Une tâche planifiée du travailleur : quand elle a été faite pour la dernière fois, quand elle revient, sa dernière erreur
export type TachePlanifiee = { type: string; derniere: string | null; prochaine: string | null; echecs: number; erreur: string | null };

export type EtatDesSources = {
  drive: { dossier: string; repere: boolean; notifications: string | null; dernier: PassageDrive | null; fichiers: FichierDeLaSource[]; ecartes: number } | null;
  gmail: { boite: string | null; dernier: PassageGmail | null; brouillons: number; aLaMain: number; repondus: number } | null;
  taches: TachePlanifiee[];
};

export type BrouillonGmail = { fil: string } & SuiviFil;

const lireJson = <T>(fichier: string): Promise<T | null> =>
  readFile(fichier, "utf8").then(
    (t) => JSON.parse(t) as T,
    (e) => {
      if (e.code === "ENOENT") return null; // la source n'est pas encore branchée
      throw e;
    },
  );

export function lecteurDesSources(base: Base, fichiers = { drive: ETAT_DRIVE, gmail: ETAT_GMAIL }) {
  return {
    async sources(profil: Profil): Promise<EtatDesSources> {
      const [drive, gmail] = [await lireJson<EtatDrive>(fichiers.drive), await lireJson<EtatGmail>(fichiers.gmail)];
      const tous = Object.entries(drive?.fichiers ?? {}).map(([id, f]) => ({
        document: f.document,
        nom: f.nom,
        acces: f.acces,
        refus: f.refus ?? null,
        version: f.version,
        modifie: f.modifie ?? null,
        lu: f.lu ?? null,
        lien: lienDuFichier(id, f.mimeType),
      }));
      const visibles = tous.filter((f) => (f.acces ? NIVEAUX[profil].includes(f.acces) : profil === "rh"));
      const fils = Object.values(gmail?.fils ?? {});
      const compte = (etat: SuiviFil["etat"]) => fils.filter((f) => f.etat === etat).length;
      return {
        drive: drive && {
          dossier: drive.dossier,
          repere: drive.jeton !== null,
          notifications: drive.canal?.expiration ? new Date(Number(drive.canal.expiration)).toISOString() : null,
          dernier: drive.dernier ?? null,
          fichiers: visibles.sort((a, b) => (b.modifie ?? "").localeCompare(a.modifie ?? "")),
          ecartes: tous.filter((f) => !f.acces).length,
        },
        gmail: gmail && { boite: gmail.boite, dernier: gmail.dernier ?? null, brouillons: compte("brouillon"), aLaMain: compte("a-la-main"), repondus: compte("repondu") },
        taches: await tachesPlanifiees(base),
      };
    },

    // Les fils de la boîte RH, les plus récents d'abord : brouillons en attente, fils pour un humain, fils répondus
    async brouillons(): Promise<BrouillonGmail[]> {
      const gmail = await lireJson<EtatGmail>(fichiers.gmail);
      return Object.entries(gmail?.fils ?? {})
        .map(([fil, f]) => ({ fil, ...f }))
        .sort((a, b) => b.le.localeCompare(a.le));
    },
  };
}

// Les tâches qui reviennent (drive, gmail) et la réindexation : la dernière faite, la prochaine prévue, les échecs du jour
export async function tachesPlanifiees(base: Base): Promise<TachePlanifiee[]> {
  const { rows: existe } = await base.query<{ existe: boolean }>("SELECT to_regclass('taches') IS NOT NULL AS existe");
  if (!existe[0].existe) return [];
  const { rows } = await base.query<TachePlanifiee>(
    `SELECT type,
       max(termine_le) FILTER (WHERE etat = 'faite') AS derniere,
       min(disponible_le) FILTER (WHERE etat = 'en_attente') AS prochaine,
       count(*) FILTER (WHERE etat = 'echouee' AND termine_le > now() - interval '1 day')::int AS echecs,
       (array_agg(erreur ORDER BY id DESC) FILTER (WHERE erreur IS NOT NULL AND etat <> 'faite'))[1] AS erreur
     FROM taches WHERE type IN ('drive', 'gmail', 'reindexer') GROUP BY type ORDER BY type`,
  );
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d === null ? null : String(d));
  return rows.map((r) => ({ ...r, derniere: iso(r.derniere), prochaine: iso(r.prochaine) }));
}
