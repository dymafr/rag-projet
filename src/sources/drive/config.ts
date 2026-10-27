// La configuration de la source Google Drive (chapitre 16) : quel dossier synchroniser, et comment lire ce qu'on y trouve.
// Rien de secret ici : la clé du compte de service est dans un fichier à part (jeton.ts). Le fichier config/drive.json
// est versionné ; le dossier de votre compte de test vient de DRIVE_DOSSIER, et l'adresse de l'API de DRIVE_ADRESSE
// (le faux Drive des démonstrations ; absente : le vrai)
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { Metadonnees } from "../../ingestion/metadonnees.ts";

export const ConfigDrive = z.strictObject({
  dossier: z.string().regex(/^[\w-]{10,}$/, "l'identifiant du dossier, tel qu'il apparaît dans son adresse : drive.google.com/drive/folders/<identifiant>"),
  // Le type des documents d'après le sous-dossier de premier niveau qui les contient : Politiques/… → politique
  types: z.record(z.string(), Metadonnees.shape.type),
  typeParDefaut: Metadonnees.shape.type,
  sites: Metadonnees.shape.site, // les sites d'un document qui ne dit rien (sa propriété site, sinon)
});
export type ConfigDrive = z.infer<typeof ConfigDrive>;

export async function lireConfigDrive(fichier = "config/drive.json"): Promise<ConfigDrive> {
  const brute = JSON.parse(await readFile(fichier, "utf8"));
  const lue = ConfigDrive.safeParse({ ...brute, ...(process.env.DRIVE_DOSSIER && { dossier: process.env.DRIVE_DOSSIER }) });
  if (!lue.success) throw new Error(`${fichier} : configuration invalide\n${z.prettifyError(lue.error)}`);
  return lue.data;
}
