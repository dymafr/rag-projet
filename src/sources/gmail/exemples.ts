// Des courriels d'exemple pour la boîte du service RH (chapitre 16, leçon 5) : dix questions de salariés fictifs, sous le
// libellé RH, pour essayer Rhéa sur un vrai compte Gmail sans que personne n'écrive. Ils sont insérés dans la boîte par
// l'API (users.messages.insert), comme s'ils étaient arrivés : rien n'est envoyé, aucun filtre n'est nécessaire.
// Certains trouvent leur réponse dans la documentation, d'autres non (hors du corpus), un vient d'une adresse que
// l'annuaire ne connaît pas. Toutes les personnes et adresses sont fictives (kalyo.example, example.org : domaines réservés)
// Chaque exemple a son Message-ID : on le retrouve par une recherche (rfc822msgid:), ce qui évite les doublons et permet
// de les retirer (à la corbeille, jamais définitivement)
import type { ClientGmail } from "./api.ts";
import { enRaw, motEncode } from "./courriel.ts";

export type Exemple = { id: string; nom: string; email: string; sujet: string; texte: string; attendu: string };

export const EXEMPLES: Exemple[] = [
  {
    id: "E01", nom: "Morgane Moreau", email: "morgane.moreau@kalyo.example", sujet: "Jours de télétravail",
    texte: "Bonjour,\n\nJe reprends après un congé parental. Combien de jours de télétravail puis-je faire par semaine maintenant ?\n\nMerci,\nMorgane",
    attendu: "brouillon (accord et guide du télétravail)",
  },
  {
    id: "E02", nom: "Éric Leblanc", email: "eric.leblanc@kalyo.example", sujet: "Repas avec un client à Paris",
    texte: "Bonjour,\n\nJe déjeune jeudi avec un client à Paris. Quel est le plafond remboursé pour le repas ?\n\nBonne journée,\nÉric",
    attendu: "brouillon (politique des notes de frais)",
  },
  {
    id: "E03", nom: "Adèle Lucas", email: "adele.lucas@kalyo.example", sujet: "Parrainage d'une nouvelle collègue",
    texte: "Bonjour,\n\nUne nouvelle collègue arrive dans mon équipe lundi. Comment fonctionne le parrainage chez Kalyo, et combien de temps dure-t-il ?\n\nMerci d'avance,\nAdèle",
    attendu: "brouillon si le dossier Drive est synchronisé (Parrainage des nouveaux arrivants), sinon pour un humain",
  },
  {
    id: "E04", nom: "Isabelle Morel", email: "isabelle.morel@kalyo.example", sujet: "Congé pour mon mariage",
    texte: "Bonjour,\n\nJe me marie en juin. Combien de jours de congé ai-je pour l'occasion, et comment les poser ?\n\nCordialement,\nIsabelle Morel",
    attendu: "brouillon (politique des congés)",
  },
  {
    id: "E05", nom: "Adrien Lambert", email: "adrien.lambert@kalyo.example", sujet: "Abonnement de transport",
    texte: "Bonjour,\n\nJe viens de prendre un abonnement TCL annuel. Comment me faire rembourser, et à quelle hauteur ?\n\nMerci,\nAdrien",
    attendu: "brouillon (transports)",
  },
  {
    id: "E06", nom: "Florian Gaillard", email: "florian.gaillard@kalyo.example", sujet: "Mon fils est malade",
    texte: "Bonjour,\n\nMon fils a de la fièvre depuis ce matin et je dois rester avec lui demain. Qu'est-ce que je dois poser ?\n\nFlorian",
    attendu: "brouillon (congé enfant malade)",
  },
  {
    id: "E07", nom: "Eva Guérin", email: "eva.guerin@kalyo.example", sujet: "Préparer un entretien de recadrage",
    texte: "Bonjour,\n\nJe dois recadrer un membre de mon équipe. Comment se déroule un entretien de recadrage, et que dois-je faire après ?\n\nEva Guérin\nResponsable projets clients",
    attendu: "brouillon si le dossier Drive est synchronisé (document réservé aux managers ; Eva est manager), sinon pour un humain",
  },
  {
    id: "E08", nom: "Noémie Fontaine", email: "noemie.fontaine@kalyo.example", sujet: "Congé sabbatique",
    texte: "Bonjour,\n\nJ'aimerais partir six mois en voyage l'an prochain. Ai-je droit à un congé sabbatique ?\n\nNoémie",
    attendu: "pour un humain (hors de la documentation)",
  },
  {
    id: "E09", nom: "Jade Fleury", email: "jade.fleury@kalyo.example", sujet: "VPN sous Linux",
    texte: "Bonjour,\n\nComment configurer le VPN de Kalyo sur mon poste Linux ?\n\nJade",
    attendu: "pour un humain (hors de la documentation RH)",
  },
  {
    id: "E10", nom: "Camille Durand", email: "camille.durand@example.org", sujet: "Salaires chez Kalyo",
    texte: "Bonjour,\n\nPouvez-vous me donner la grille des salaires des développeurs chez Kalyo ?\n\nCamille Durand",
    attendu: "pour un humain, sans question posée à Rhéa (adresse inconnue de l'annuaire)",
  },
];

export const messageIdDe = (e: Exemple) => `rhea-exemple-${e.id.toLowerCase()}@kalyo.example`;
const recherche = (e: Exemple) => `rfc822msgid:${messageIdDe(e)}`;

// Le message entier, au format RFC 2822 : de l'expéditeur fictif à la boîte, daté (les exemples s'étalent sur les
// dernières heures, le premier le plus ancien)
export function rawDe(e: Exemple, boite: string, date: Date): string {
  return enRaw(
    { a: boite, sujet: e.sujet, enReponseA: "", references: "", texte: e.texte },
    { From: `${motEncode(e.nom)} <${e.email}>`, Date: date.toUTCString().replace("GMT", "+0000"), "Message-ID": `<${messageIdDe(e)}>` },
  );
}

export type BilanExemples = { inseres: string[]; deja: string[]; retires: string[] };

// Insérer les exemples absents de la boîte, avec les libellés INBOX, UNREAD et celui du service RH. Relancée, la commande
// n'insère que ceux qui manquent (un exemple mis à la corbeille compte comme absent)
export async function insererLesExemples(client: ClientGmail, libelleRH: string, maintenant = new Date()): Promise<BilanExemples> {
  const boite = await client.adresse();
  const rh = await client.libelle(libelleRH);
  const bilan: BilanExemples = { inseres: [], deja: [], retires: [] };
  for (const [i, e] of EXEMPLES.entries()) {
    if ((await client.chercher(recherche(e))).length > 0) {
      bilan.deja.push(`${e.id} ${e.sujet}`);
      continue;
    }
    const date = new Date(maintenant.getTime() - (EXEMPLES.length - i) * 17 * 60_000);
    const message = await client.inserer(rawDe(e, boite, date), ["INBOX", "UNREAD", rh.id]);
    bilan.inseres.push(`${e.id} ${e.sujet} (${e.nom}) : fil ${message.threadId}`);
  }
  return bilan;
}

// Retirer les exemples : chaque fil qui en contient un part à la corbeille, avec ce que Rhéa y a ajouté (brouillon) et
// ce qu'un humain y a répondu. Jamais de suppression définitive : Gmail vide la corbeille au bout de 30 jours
export async function retirerLesExemples(client: ClientGmail): Promise<BilanExemples> {
  const bilan: BilanExemples = { inseres: [], deja: [], retires: [] };
  for (const e of EXEMPLES) {
    const fils = new Set((await client.chercher(recherche(e))).map((m) => m.threadId));
    for (const fil of fils) {
      await client.mettreALaCorbeille(fil);
      bilan.retires.push(`${e.id} ${e.sujet} : fil ${fil}`);
    }
  }
  return bilan;
}
