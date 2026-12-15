// La configuration de la boîte du service RH (chapitre 16, leçon 5) : quel libellé lire, et quels libellés poser. Rien de
// secret ici : le client OAuth et le jeton de la boîte sont dans secrets/ (jeton.ts). L'adresse de l'API vient de
// GMAIL_ADRESSE (le faux Gmail des démonstrations ; absente : le vrai)
import { readFile } from "node:fs/promises";
import { z } from "zod";

const Nom = z.string().trim().min(1).max(225, "un nom de libellé : 225 caractères au plus");

export const ConfigGmail = z.strictObject({
  libelle: Nom, // les fils à traiter : ceux qui portent ce libellé (posé à la main, ou par un filtre de Gmail)
  traite: Nom, // posé quand le brouillon de Rhéa attend dans le fil
  aLaMain: Nom, // posé quand Rhéa ne prépare rien (expéditeur inconnu, pas de réponse sourcée) : un humain s'en charge
  signature: z.string().trim().min(1),
  parPassage: z.int().min(1).max(100), // au plus tant de questions à Rhéa par passage : chacune coûte un appel au LLM
});
export type ConfigGmail = z.infer<typeof ConfigGmail>;

export async function lireConfigGmail(fichier = "config/gmail.json"): Promise<ConfigGmail> {
  const lue = ConfigGmail.safeParse(JSON.parse(await readFile(fichier, "utf8")));
  if (!lue.success) throw new Error(`${fichier} : configuration invalide\n${z.prettifyError(lue.error)}`);
  return lue.data;
}
