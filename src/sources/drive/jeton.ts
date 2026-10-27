// Le jeton d'accès à l'API Drive (chapitre 16, leçon 2). Rhéa n'est pas une personne : elle se connecte avec un compte de
// service, un compte Google fait pour un programme, qui n'a accès qu'à ce qu'on partage avec lui (le dossier de Kalyo, en
// lecture). Sa clé est un fichier JSON, créé dans la console Google Cloud : un secret, comme une clé d'API, jamais dans
// git ni à l'écran. GOOGLE_APPLICATION_CREDENTIALS donne son chemin ; la bibliothèque de Google en tire un jeton valable
// une heure, et le renouvelle seule
import { GoogleAuth } from "google-auth-library";

// Lecture seule : Rhéa ne modifie jamais Drive. Ce périmètre couvre les fichiers, leurs droits et les changements
export const PERIMETRE = "https://www.googleapis.com/auth/drive.readonly";

export function jetonDuCompteDeService(): () => Promise<string> {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) throw new Error("GOOGLE_APPLICATION_CREDENTIALS : le chemin du fichier de clé du compte de service");
  const auth = new GoogleAuth({ scopes: [PERIMETRE] });
  return async () => {
    const jeton = await auth.getAccessToken();
    if (!jeton) throw new Error("Drive : aucun jeton d'accès obtenu pour le compte de service");
    return jeton;
  };
}
