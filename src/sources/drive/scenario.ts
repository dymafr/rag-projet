// Le dossier Drive de Kalyo pour les démonstrations et les tests (chapitre 16) : quelques documents RH qui ne sont pas dans
// le corpus local, rangés par sous-dossier et partagés comme dans une vraie entreprise. Avec le domaine entier, avec un
// groupe (tous les salariés, les managers, le service RH), avec une seule personne ; un tableur, qu'on ne sait pas lire.
// Comme dans Drive, un fichier porte aussi les droits de son dossier
// Toutes les personnes et adresses sont fictives (kalyo.example)
import type { Permission } from "./api.ts";
import type { FauxDrive } from "./faux-drive.ts";

export const DOMAINE = "kalyo.example";
export const GROUPES = { salarie: `salaries@${DOMAINE}`, manager: `managers@${DOMAINE}`, rh: `rh@${DOMAINE}` };

type Droit = Omit<Permission, "id">;
// Le propriétaire d'un fichier est toujours une personne : celle qui l'a créé
const proprietaire: Droit = { type: "user", role: "owner", emailAddress: `documentation.rh@${DOMAINE}` };
// Le compte de service de Rhéa, avec qui le dossier est partagé en lecture : ce droit, comme ceux d'un dossier, passe à
// tout ce qu'il contient (Drive les rend avec ceux du fichier)
export const COMPTE_DE_SERVICE = "rhea-drive@kalyo-rhea.iam.gserviceaccount.com";
const rhea: Droit = { type: "user", role: "reader", emailAddress: COMPTE_DE_SERVICE };
const base = [proprietaire, rhea];
const domaine: Droit = { type: "domain", role: "reader", domain: DOMAINE };
const groupe = (email: string, role: Droit["role"] = "reader"): Droit => ({ type: "group", role, emailAddress: email });

// Un PDF d'une page, écrit à la main : assez pour que l'ingestion du chapitre 4 en extraie le texte. Les caractères
// accentués passent en WinAnsi, l'encodage des polices standard du PDF (le même que Latin-1 pour le français)
export function pdfMinimal(titre: string, lignes: { texte: string; taille?: number }[]): Buffer {
  const echapper = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  let y = 780;
  const flux = lignes
    .map(({ texte, taille = 11 }) => {
      y -= taille + 10;
      return `BT /F1 ${taille} Tf 56 ${y} Td (${echapper(texte)}) Tj ET`;
    })
    .join("\n");
  const objets = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(flux, "latin1")} >>\nstream\n${flux}\nendstream`,
    `<< /Title (${echapper(titre)}) >>`,
  ];
  let pdf = "%PDF-1.4\n";
  const positions: number[] = [];
  objets.forEach((objet, i) => {
    positions.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objet}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n${positions.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

export const PARRAINAGE = `# Parrainage des nouveaux arrivants

## Le principe

Chaque salarié qui rejoint Kalyo a un parrain ou une marraine pendant ses trois premiers mois : un collègue d'un autre
service, volontaire, qui répond aux questions du quotidien et l'aide à trouver ses repères.

## Qui peut parrainer

Tout salarié présent depuis au moins un an peut se porter volontaire auprès du service RH. Un parrain accompagne une
seule personne à la fois.

## Ce que prévoit Kalyo

Un déjeuner de rencontre la première semaine, pris en charge sur note de frais, puis un point d'une demi-heure chaque
mois. Le temps de parrainage est du temps de travail.`;

export const JOURNEE_SOLIDAIRE = `# Journée solidaire

## Une journée par an pour une association

Chaque salarié peut consacrer une journée de travail par an à une association partenaire de Kalyo, sur son temps de
travail et sans perte de salaire.

## Comment la poser

La journée se pose dans l'espace RH, rubrique « Absences », au moins trois semaines à l'avance, avec l'accord du manager.
La liste des associations partenaires est tenue à jour par le service RH.`;

export const RECADRAGE = `# Conduire un entretien de recadrage

## Quand le proposer

Quand un comportement ou un résultat pose problème de façon répétée, et après au moins un échange informel resté sans
effet. Un entretien de recadrage n'est pas une sanction disciplinaire.

## Le déroulé

1. Rappeler les faits, datés et précis, sans jugement sur la personne.
2. Écouter le point de vue du salarié.
3. Convenir ensemble de ce qui doit changer, et d'une date pour en reparler.

## Après l'entretien

Le manager envoie un compte rendu écrit au salarié dans les deux jours ouvrés, et en garde une copie. Le service RH
peut l'accompagner dans la préparation.`;

export const PRIMES_BROUILLON = `# Enveloppe des primes d'équipe 2027 (brouillon)

Document de travail des managers, avant arbitrage de la direction.

## Répartition envisagée

Une enveloppe par équipe, proportionnelle à l'effectif, répartie par le manager selon les objectifs collectifs.`;

export const SIGNALEMENT = `# Traiter un signalement : guide du service RH

## À la réception

Accuser réception par écrit sous sept jours, sans jamais révéler l'identité de la personne qui signale. Ouvrir un
dossier confidentiel, accessible aux seules personnes chargées de l'enquête.

## L'enquête

Entendre séparément chaque personne concernée. Consigner chaque entretien dans le dossier.

## La clôture

Informer la personne qui a signalé des suites données, dans un délai raisonnable.`;

export const NOTES_COMITE = `# Notes de préparation : comité social

Points à aborder avec les représentants du personnel ; notes personnelles, non relues.`;

export const FAQ_ARRIVEES = `# FAQ des nouveaux arrivants

## Quand reçoit-on son ordinateur ?

Le jour de l'arrivée, au service informatique du site, dès 9 heures.

## Qui contacter pour une question pratique ?

Votre parrain ou votre marraine d'abord, puis l'accueil du site.

## Où trouver les documents RH ?

Dans l'espace RH, et en posant la question à Rhéa.`;

export const LIVRET = pdfMinimal("Livret d'accueil", [
  { texte: "Livret d'accueil", taille: 20 },
  { texte: "Votre premier jour", taille: 14 },
  { texte: "Présentez-vous à l'accueil du site à 9 heures : on vous remet votre badge et votre ordinateur." },
  { texte: "Votre manager vous présente l'équipe, puis votre parrain ou votre marraine." },
  { texte: "Vos premières semaines", taille: 14 },
  { texte: "Un point avec votre manager à la fin de la première semaine, puis à la fin du premier mois." },
  { texte: "La formation aux outils internes a lieu le deuxième mardi de chaque mois." },
]);

// Le dossier de Kalyo dans un faux Drive : les identifiants de chaque élément, par nom
export function scenarioKalyo(drive: FauxDrive) {
  const racine = drive.dossier("Kalyo RH", null, [...base]);
  const politiques = drive.dossier("Politiques", racine, [...base, domaine]);
  const managers = drive.dossier("Managers", racine, [...base, groupe(GROUPES.manager), groupe(GROUPES.rh)]);
  const rh = drive.dossier("RH", racine, [...base, groupe(GROUPES.rh)]);
  const faq = drive.dossier("FAQ", racine, [...base, domaine]);
  const ids = {
    racine,
    politiques,
    managers,
    rh,
    faq,
    parrainage: drive.doc("Parrainage des nouveaux arrivants", politiques, PARRAINAGE, [...base, domaine]),
    solidaire: drive.doc("Journée solidaire", politiques, JOURNEE_SOLIDAIRE, [...base, groupe(GROUPES.salarie)]),
    livret: drive.pdf("Livret d'accueil.pdf", politiques, LIVRET, [...base, domaine]),
    recadrage: drive.doc("Conduire un entretien de recadrage", managers, RECADRAGE, [...base, groupe(GROUPES.manager), groupe(GROUPES.rh)]),
    primes: drive.doc("Enveloppe des primes d'équipe 2027 (brouillon)", racine, PRIMES_BROUILLON, [...base, groupe(GROUPES.manager, "writer")]),
    signalement: drive.doc("Traiter un signalement : guide du service RH", rh, SIGNALEMENT, [...base, groupe(GROUPES.rh)]),
    notes: drive.doc("Notes de préparation : comité social", racine, NOTES_COMITE, [...base, { type: "user", role: "writer", emailAddress: `nadia.roux@${DOMAINE}` }]),
    faqArrivees: drive.doc("FAQ des nouveaux arrivants", faq, FAQ_ARRIVEES, [...base, domaine]),
    tableur: drive.autre("Suivi des arrivées", "application/vnd.google-apps.spreadsheet", rh),
  };
  return ids;
}
