// Le miroir local de Drive (chapitre 16, leçon 2) : chaque fichier retenu devient un fichier de corpus/drive, au format
// que l'ingestion du chapitre 4 sait déjà lire. Un Google Doc, exporté en Markdown, avec ses métadonnées en en-tête YAML ;
// un PDF, tel quel, avec un fichier YAML voisin. L'ingestion fait le reste comme pour tout le corpus : secrets caviardés,
// doublons, versions, empreintes ; le découpage et l'indexation suivent, incrémentaux (seul ce qui a changé est revectorisé)
import { createHash } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stringify } from "yaml";
import { detecterLangue, type Metadonnees } from "../../ingestion/metadonnees.ts";
import { GOOGLE_DOC, type FichierDrive } from "./api.ts";
import type { ConfigDrive } from "./config.ts";

export const MIROIR = "corpus/drive";

// L'identifiant d'un document venu de Drive : stable (le même fichier garde le même, même renommé ou déplacé) et au format
// du corpus (majuscules, chiffres, tirets). DRV- et le début de l'empreinte de l'identifiant Drive
export const idDuDocument = (idDrive: string) => `DRV-${createHash("sha256").update(idDrive).digest("hex").slice(0, 10).toUpperCase()}`;

// Les métadonnées d'un fichier Drive. Drive ne connaît ni le type d'un document ni sa date d'effet : le type vient du
// sous-dossier (config/drive.json), la date d'effet et les sites, des propriétés du fichier s'il en a, sinon de sa date
// de création et des sites par défaut. L'accès, de ses droits (leçon 3)
export function metadonneesDrive(fichier: FichierDrive, sousDossier: string | null, texte: string, acces: Metadonnees["acces"], config: ConfigDrive): Metadonnees {
  const p = fichier.properties ?? {};
  const sites = p.site?.split(",").map((s) => s.trim()) as Metadonnees["site"] | undefined;
  return {
    id: idDuDocument(fichier.id),
    titre: fichier.name.replace(/\.pdf$/i, ""),
    type: (sousDossier && config.types[sousDossier]) || config.typeParDefaut,
    date_effet: /^\d{4}-\d{2}-\d{2}$/.test(p.date_effet ?? "") ? p.date_effet! : fichier.createdTime.slice(0, 10),
    ...(p.remplace && { remplace: p.remplace }),
    acces,
    // Un PDF n'a pas encore de texte ici (l'ingestion l'extraira) : sa propriété langue, sinon le français
    langue: p.langue === "fr" || p.langue === "en" ? p.langue : texte ? detecterLangue(texte) : "fr",
    site: sites?.length ? sites : config.sites,
  };
}

// Écrire sans jamais laisser un fichier à moitié écrit : dans un fichier temporaire, puis renommé (un renommage est atomique)
async function ecrire(chemin: string, contenu: string | Buffer) {
  await writeFile(`${chemin}.tmp`, contenu);
  await rename(`${chemin}.tmp`, chemin);
}

// Le chemin du fichier de miroir d'un document, selon son format
export const cheminDuMiroir = (id: string, mimeType: string, racine = MIROIR) => join(racine, `${id}${mimeType === GOOGLE_DOC ? ".md" : ".pdf"}`);

export async function ecrireDansLeMiroir(metadonnees: Metadonnees, mimeType: string, contenu: string | Buffer, racine = MIROIR): Promise<string> {
  await mkdir(racine, { recursive: true });
  const chemin = cheminDuMiroir(metadonnees.id, mimeType, racine);
  if (mimeType === GOOGLE_DOC) {
    await ecrire(chemin, `---\n${stringify(metadonnees).trim()}\n---\n\n${String(contenu).trim()}\n`);
  } else {
    await ecrire(chemin.replace(/\.pdf$/, ".yaml"), stringify(metadonnees)); // les métadonnées d'abord : l'ingestion lit le PDF avec elles
    await ecrire(chemin, contenu);
  }
  return chemin;
}

export async function retirerDuMiroir(chemin: string) {
  await rm(chemin, { force: true });
  if (chemin.endsWith(".pdf")) await rm(chemin.replace(/\.pdf$/, ".yaml"), { force: true });
}
