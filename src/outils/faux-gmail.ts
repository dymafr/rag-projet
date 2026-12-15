// Le faux Gmail du service RH (chapitre 16, leçon 5), pour essayer sans compte Google : un serveur local qui répond comme
// l'API Gmail, avec la boîte de src/sources/gmail/faux-gmail.ts. On y joue, dans son terminal, les salariés qui écrivent
// et l'humain du service RH qui relit et envoie ; dans un autre terminal, npm run gmail -- preparer fait le reste.
// Lancement : npm run gmail:faux   puis, dans un autre terminal (le serveur de Rhéa tourne) :
//             GMAIL_ADRESSE=http://127.0.0.1:4556 npm run gmail -- preparer
import { createInterface } from "node:readline/promises";
import { FauxGmail, scenarioBoiteRH } from "../sources/gmail/faux-gmail.ts";

const gmail = new FauxGmail();
scenarioBoiteRH(gmail);
const adresse = await gmail.demarrer(Number(process.env.FAUX_GMAIL_PORT ?? 4556));
console.log(`Faux Gmail sur ${adresse}, boîte ${gmail.adresseDeLaBoite}`);

const AIDE = `Commandes (n : le numéro du fil dans la liste) :
  liste                         les fils, leurs libellés et leurs brouillons
  lire n                        les messages d'un fil, en entier
  ecrire adresse | sujet | texte    un salarié écrit au service RH (libellé RH)
  suite n texte                 le salarié répond dans le fil
  envoyer n [texte corrigé]     l'humain du service RH envoie le brouillon du fil, corrigé s'il donne un texte
  panne k                       les k prochaines requêtes échouent (429, quota dépassé)
  quitter`;
console.log(AIDE);

const lignes = createInterface({ input: process.stdin, output: process.stdout });
const fil = (n: string) => {
  const f = gmail.liste()[Number(n) - 1];
  if (!f) throw new Error(`pas de fil ${n} : tapez liste`);
  return f;
};
for await (const ligne of lignes) {
  const [commande, n, ...reste] = ligne.trim().split(/\s+/);
  try {
    if (!commande) continue;
    if (commande === "quitter") break;
    if (commande === "liste") {
      gmail.liste().forEach((f, i) => {
        const dernier = f.messages.at(-1)!;
        const libelles = [...new Set(f.messages.flatMap((m) => m.libelles))].filter((l) => !["INBOX", "UNREAD"].includes(l));
        console.log(`${String(i + 1).padStart(3)}  ${dernier.sujet}  (${f.messages.length} message(s) ; ${libelles.join(", ") || "sans libellé"}${f.brouillons.length ? ` ; brouillon ${f.brouillons.join(", ")}` : ""})`);
      });
    } else if (commande === "lire") {
      for (const m of fil(n).messages) console.log(`--- ${m.de} [${m.libelles.join(", ")}]\n${m.texte}`);
    } else if (commande === "ecrire") {
      const [de, sujet, texte] = ligne.slice("ecrire".length).split("|").map((s) => s.trim());
      if (!de || !sujet || !texte) throw new Error("ecrire adresse | sujet | texte");
      gmail.recevoir({ de, sujet, texte });
      console.log("reçu");
    } else if (commande === "suite") {
      const f = fil(n);
      const premier = f.messages.find((m) => !m.libelles.includes("SENT") && !m.libelles.includes("DRAFT"))!;
      gmail.recevoir({ de: premier.de, sujet: `Re: ${premier.sujet.replace(/^re:\s*/i, "")}`, texte: reste.join(" "), fil: f.id });
      console.log("reçu");
    } else if (commande === "envoyer") {
      const f = fil(n);
      if (f.brouillons.length === 0) throw new Error("pas de brouillon dans ce fil");
      gmail.envoyerBrouillon(f.brouillons[0], reste.length ? reste.join(" ") : undefined);
      console.log(reste.length ? "envoyé, corrigé" : "envoyé tel quel");
    } else if (commande === "panne") {
      gmail.pannes = Number(n);
    } else console.log(AIDE);
  } catch (erreur) {
    console.log((erreur as Error).message);
  }
}
lignes.close();
await gmail.arreter();
