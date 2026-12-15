// L'accès à la boîte du service RH (chapitre 16, leçon 5). Pour Drive, un compte de service suffisait : on partage un
// dossier avec lui. Une boîte Gmail ne se partage pas ainsi : sans Google Workspace (et sa délégation à l'échelle du
// domaine), seul son propriétaire peut ouvrir l'accès, une fois, dans son navigateur. C'est le flux OAuth d'une
// application installée : Rhéa ouvre une adresse de Google, la personne se connecte et accepte ; Google renvoie un code
// à une adresse de retour locale (127.0.0.1), que Rhéa échange contre un jeton de rafraîchissement, gardé dans secrets/.
// PKCE : Rhéa tire un secret au hasard et n'envoie d'abord que son empreinte ; seul celui qui a lancé le flux peut
// échanger le code. Le client OAuth (de type « Application de bureau ») vient de la console Google Cloud : un fichier JSON
// dans secrets/, dont le « secret » n'en est pas un pour Google (une application installée ne garde aucun secret)
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";

// gmail.modify : lire les fils, créer des brouillons, poser des libellés. C'est la plus petite portée qui permette de
// poser un libellé sur un fil (threads.modify) ; aucune portée de Gmail ne crée des brouillons sans permettre aussi
// l'envoi (gmail.compose non plus). L'envoi, Rhéa ne le fait jamais : son client Gmail n'a pas d'appel pour cela
export const PORTEES = ["https://www.googleapis.com/auth/gmail.modify"];

export const CLIENT_OAUTH = process.env.GMAIL_CLIENT ?? "secrets/gmail-client.json";
export const JETON_GMAIL = process.env.GMAIL_JETON ?? "secrets/gmail-jeton.json";

type ClientInstalle = { installed: { client_id: string; client_secret?: string } };

async function lireClient(fichier = CLIENT_OAUTH): Promise<{ clientId: string; clientSecret?: string }> {
  const lu = JSON.parse(await readFile(fichier, "utf8").catch(() => {
    throw new Error(`${fichier} absent : créez un client OAuth « Application de bureau » dans la console Google Cloud, et téléchargez son JSON ici`);
  })) as ClientInstalle;
  if (!lu.installed?.client_id) throw new Error(`${fichier} : un client OAuth de type « Application de bureau » est attendu (clé installed)`);
  return { clientId: lu.installed.client_id, clientSecret: lu.installed.client_secret };
}

// L'adresse à ouvrir pour accorder l'accès. access_type offline : un jeton de rafraîchissement, pour travailler sans
// personne devant l'écran ; prompt consent : Google le redonne même si l'accès a déjà été accordé
export function adresseDAutorisation(client: OAuth2Client, retour: string, challenge: string, etat: string) {
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: PORTEES,
    redirect_uri: retour,
    code_challenge: challenge,
    code_challenge_method: CodeChallengeMethod.S256,
    state: etat,
  });
}

// npm run gmail -- autoriser : le flux complet, une fois. ouvrir : ce qu'on fait de l'adresse (l'afficher, par défaut)
export async function autoriser(ouvrir: (adresse: string) => void = (a) => console.log(`Ouvrez cette adresse dans votre navigateur :\n${a}`)) {
  const { clientId, clientSecret } = await lireClient();
  // Un port libre sur 127.0.0.1, choisi par le système : l'adresse de retour d'une application de bureau
  const serveur = http.createServer();
  serveur.listen(0, "127.0.0.1");
  await once(serveur, "listening");
  const retour = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  const client = new OAuth2Client({ clientId, clientSecret, redirectUri: retour });
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const etat = randomBytes(16).toString("hex"); // renvoyé tel quel par Google : la réponse vient bien de ce flux
  try {
    const code = await new Promise<string>((fini, echec) => {
      serveur.on("request", (req, res) => {
        const p = new URL(req.url ?? "/", retour).searchParams;
        if (!p.has("code") && !p.has("error")) return void res.writeHead(404).end();
        const ok = p.get("state") === etat && p.get("code");
        res.writeHead(ok ? 200 : 400, { "content-type": "text/plain; charset=utf-8" }).end(ok ? "Accès accordé à Rhéa. Vous pouvez fermer cet onglet." : "Accès refusé, ou réponse inattendue.");
        if (ok) fini(p.get("code")!);
        else echec(new Error(`autorisation refusée : ${p.get("error") ?? "état inattendu"}`));
      });
      ouvrir(adresseDAutorisation(client, retour, codeChallenge!, etat));
    });
    const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: retour });
    if (!tokens.refresh_token) throw new Error("Google n'a pas rendu de jeton de rafraîchissement : retirez l'accès de Rhéa dans votre compte Google, puis recommencez");
    // Le jeton ouvre la boîte : lisible par vous seul (0600), dans secrets/, jamais affiché
    await writeFile(JETON_GMAIL, JSON.stringify({ refresh_token: tokens.refresh_token, scope: tokens.scope }, null, 2), { mode: 0o600 });
    return { portees: tokens.scope ?? "" };
  } finally {
    serveur.close();
  }
}

// Un jeton d'accès valide pour l'API Gmail : la bibliothèque l'obtient avec le jeton de rafraîchissement, et le renouvelle
// seule quand il expire (au bout d'une heure)
export async function jetonGmail(): Promise<() => Promise<string>> {
  const { clientId, clientSecret } = await lireClient();
  const lu = JSON.parse(await readFile(JETON_GMAIL, "utf8").catch(() => {
    throw new Error(`${JETON_GMAIL} absent : lancez npm run gmail -- autoriser`);
  })) as { refresh_token: string };
  const client = new OAuth2Client({ clientId, clientSecret });
  client.setCredentials({ refresh_token: lu.refresh_token });
  return async () => {
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Gmail : aucun jeton d'accès obtenu (accès retiré, ou jeton expiré : relancez npm run gmail -- autoriser)");
    return token;
  };
}
