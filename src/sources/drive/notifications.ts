// Les notifications de Google Drive (chapitre 16, leçon 4). Plutôt que d'attendre le prochain passage du travailleur,
// Drive peut prévenir Rhéa à chaque changement : un POST vers une adresse HTTPS publique, sans aucun détail (ni quel
// fichier, ni quoi). On vérifie qu'il vient de Drive, par le secret donné à l'ouverture du canal, puis on avance la tâche
// drive du travailleur, qui lira la liste des changements comme d'habitude. Rien n'est lu ni écrit pendant la requête :
// Drive attend une réponse rapide, et une notification perdue n'est pas grave, le passage régulier la rattrape
import { timingSafeEqual } from "node:crypto";

// secret : celui du canal ; prevoir : avancer la tâche drive. Rend false si la notification ne vient pas de Drive
export function recevoirNotification(secret: string, prevoir: () => Promise<unknown>) {
  const attendu = Buffer.from(secret);
  return async (recu: string, etat: string): Promise<boolean> => {
    const donne = Buffer.from(recu);
    // Une comparaison en temps constant : le temps de réponse ne dit pas combien de caractères étaient justes
    if (donne.length !== attendu.length || !timingSafeEqual(donne, attendu)) return false;
    // sync : le message d'ouverture du canal, sans changement à lire ; tout autre état annonce du nouveau
    if (etat !== "sync") await prevoir();
    return true;
  };
}
