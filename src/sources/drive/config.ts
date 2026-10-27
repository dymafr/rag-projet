// La configuration de la source Google Drive (chapitre 16) : quel dossier synchroniser, et comment lire ce qu'on y trouve.
// Rien de secret ici : la clé du compte de service est dans un fichier à part (jeton.ts). Le fichier config/drive.json
// est versionné ; le dossier de votre compte de test vient de DRIVE_DOSSIER, et l'adresse de l'API de DRIVE_ADRESSE
// (le faux Drive des démonstrations ; absente : le vrai). DRIVE_CONFIG : un autre fichier, celui de votre compte de test
// (ses groupes Google ne sont pas ceux de Kalyo)
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { Metadonnees } from "../../ingestion/metadonnees.ts";

export const ConfigDrive = z.strictObject({
  dossier: z.string().regex(/^[\w-]{10,}$/, "l'identifiant du dossier, tel qu'il apparaît dans son adresse : drive.google.com/drive/folders/<identifiant>"),
  // Le type des documents d'après le sous-dossier de premier niveau qui les contient : Politiques/… → politique
  types: z.record(z.string(), Metadonnees.shape.type),
  typeParDefaut: Metadonnees.shape.type,
  sites: Metadonnees.shape.site, // les sites d'un document qui ne dit rien (sa propriété site, sinon)
  // Leçon 3 : le domaine de Kalyo, et le groupe Google de chaque profil de Rhéa, pour traduire les droits de Drive.
  // Un compte Google personnel (gmail.com) n'a pas de domaine à lui : sans domaine, seuls les groupes et le lien comptent
  domaine: z.string().regex(/^[a-z0-9.-]+\.[a-z]+$/, "un nom de domaine : kalyo.example").optional(),
  groupes: z.strictObject({ salarie: z.email(), manager: z.email(), rh: z.email() }),
});
export type ConfigDrive = z.infer<typeof ConfigDrive>;

export async function lireConfigDrive(fichier = process.env.DRIVE_CONFIG || "config/drive.json"): Promise<ConfigDrive> {
  const brute = JSON.parse(await readFile(fichier, "utf8"));
  const lue = ConfigDrive.safeParse({ ...brute, ...(process.env.DRIVE_DOSSIER && { dossier: process.env.DRIVE_DOSSIER }) });
  if (!lue.success) throw new Error(`${fichier} : configuration invalide\n${z.prettifyError(lue.error)}`);
  return lue.data;
}
