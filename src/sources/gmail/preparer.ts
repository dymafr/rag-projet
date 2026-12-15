// Rhéa prépare les réponses du service RH (chapitre 16, leçon 5). Un passage : les fils du libellé RH qui ont changé, et
// dans chacun, le dernier message d'un salarié pas encore traité. L'expéditeur est cherché dans l'annuaire ; inconnu, il
// ne reçoit rien de la documentation (le fil va à un humain). Connu, sa question part au serveur de Rhéa, par POST /ask,
// avec son matricule : mêmes droits, mêmes citations que dans l'interface. La réponse devient un brouillon dans le fil,
// sources et liens Drive en bas, et le fil reçoit le libellé « brouillon prêt ». Rien ne part : un humain relit, corrige
// s'il le faut, et envoie lui-même. Jamais d'envoi automatique
import { ErreurDeRhea, type Rhea, type Source } from "../../api/client.ts";
import { TOURS, type Echange } from "../../recherche/conversation.ts";
import { ErreurGmail, type ClientGmail, type Message } from "./api.ts";
import type { ConfigGmail } from "./config.ts";
import { enRaw, enTete, expediteur, questionDu, reponseA, sansCitation, texteDu } from "./courriel.ts";
import type { EtatGmail, SourceDuBrouillon, SuiviFil } from "./etat.ts";
import { passagere } from "../drive/api.ts";

export type Salarie = { matricule: string; prenom: string };

export type Preparation = {
  client: ClientGmail;
  config: ConfigGmail;
  etat: EtatGmail;
  rhea: Rhea;
  annuaire: (email: string) => Promise<Salarie | null>; // l'adresse → le salarié, ou null : inconnu
  lien: (document: string) => string | null; // le lien Drive d'un document, s'il vient de Drive
  enregistrer: (etat: EtatGmail) => Promise<void>;
  maintenant?: () => Date;
  // Leçon 7 : un brouillon que le service RH a corrigé avant de l'envoyer devient une question candidate (candidats.ts)
  corrige?: (c: { observation: string | null; question: string; proposee: string; envoyee: string }) => Promise<void>;
};

export type BilanGmail = { brouillons: string[]; aLaMain: string[]; repondus: string[]; corriges: string[]; reportes: string[]; erreurs: string[]; inchanges: number };

// Le même texte, aux espaces et aux retours à la ligne près : un brouillon envoyé tel quel n'est pas une correction
const normalise = (texte: string) => texte.replace(/\s+/g, " ").trim();

const venuDeLaBoite = (m: Message, boite: string) => m.labelIds?.includes("SENT") || expediteur(m).email === boite;

// Les sources d'une réponse, une par document, numérotées dans l'ordre de leur première citation ; dans le texte, chaque
// [POL-TT-02#3] devient [1]. Un courriel n'a que faire des identifiants de passages
export function numeroter(texte: string, sources: Source[], lien: (document: string) => string | null): { texte: string; sources: SourceDuBrouillon[] } {
  const parPassage = new Map(sources.map((s) => [s.id, s]));
  const numeros = new Map<string, number>();
  const liste: SourceDuBrouillon[] = [];
  const numero = (s: Source) => {
    if (!numeros.has(s.document)) {
      numeros.set(s.document, numeros.size + 1);
      liste.push({ numero: numeros.size, document: s.document, titre: s.titre, lien: lien(s.document) });
    }
    return numeros.get(s.document)!;
  };
  const renumerote = texte
    .replace(/\[([^\[\]\s]+#\d+)\]/g, (cite, id: string) => (parPassage.has(id) ? `[${numero(parPassage.get(id)!)}]` : cite))
    .replace(/(\[\d+\])(\s*\1)+/g, "$1"); // [1] [1] : une fois suffit
  return { texte: renumerote, sources: liste };
}

// Le texte du brouillon : une salutation, la réponse de Rhéa, ses sources (avec le lien Drive quand il y en a un), la
// signature du service, et une phrase qui dit qu'un assistant l'a préparée
// La salutation que le LLM écrit parfois lui-même (« Bonjour Morgane, ») : le brouillon a déjà la sienne (mesuré avec
// gemma4 sous Ollama, le 15/12/2026 : « Bonjour Morgane, » deux fois)
const SALUTATION = /^\s*(bonjour|bonsoir|hello)\b[^\n.?]{0,40}[,!]?[ \t]*\n+/i;

export function rediger(prenom: string, texte: string, sources: SourceDuBrouillon[], signature: string): string {
  texte = texte.replace(SALUTATION, "");
  const lignes = sources.map((s) => `[${s.numero}] ${s.titre} (${s.document})${s.lien ? `\n    ${s.lien}` : ""}`);
  return [`Bonjour ${prenom},`, texte.trim(), ...(lignes.length ? [`Sources :\n${lignes.join("\n")}`] : []), `Bien cordialement,\n${signature}`, "Réponse préparée avec Rhéa, l'assistant RH de Kalyo, et relue par le service RH."].join("\n\n");
}

// Les échanges précédents du fil, pour une question de suite (« Et à Paris ? ») : chaque message du salarié et la réponse
// du service qui le suit, les TOURS derniers
function historiqueDu(messages: Message[], boite: string): Echange[] {
  const echanges: Echange[] = [];
  for (let i = 0; i < messages.length - 1; i++) {
    const [question, reponse] = [messages[i], messages[i + 1]];
    if (venuDeLaBoite(question, boite) || !venuDeLaBoite(reponse, boite)) continue;
    echanges.push({ question: questionDu(question), reponse: sansCitation(texteDu(reponse)).slice(0, 4000) });
  }
  return echanges.slice(-TOURS);
}

export async function preparerLesBrouillons(p: Preparation): Promise<BilanGmail> {
  const bilan: BilanGmail = { brouillons: [], aLaMain: [], repondus: [], corriges: [], reportes: [], erreurs: [], inchanges: 0 };
  const maintenant = () => (p.maintenant?.() ?? new Date()).toISOString();
  const boite = (p.etat.boite ??= (await p.client.adresse()).toLowerCase());
  const [rh, traite, aLaMain] = [await p.client.libelle(p.config.libelle), await p.client.libelle(p.config.traite), await p.client.libelle(p.config.aLaMain)];
  let questions = 0;
  const vus = new Set<string>();

  for await (const { id, historyId } of p.client.fils(rh.id)) {
    vus.add(id);
    const connu = p.etat.fils[id];
    if (connu?.historyId === historyId) {
      bilan.inchanges++;
      continue;
    }
    if (questions >= p.config.parPassage) {
      bilan.reportes.push(`${id} : au passage suivant (${p.config.parPassage} questions au plus par passage)`);
      continue;
    }
    try {
      const fil = await p.client.fil(id);
      const messages = (fil.messages ?? []).filter((m) => !m.labelIds?.includes("DRAFT")); // nos brouillons ne sont pas des questions
      const dernier = messages.at(-1);
      if (!dernier) continue;
      const sujet = enTete(dernier, "Subject");
      const suivre = (suivi: Omit<SuiviFil, "historyId" | "message" | "le">) => {
        p.etat.fils[id] = { ...suivi, historyId: fil.historyId, message: dernier.id, le: maintenant(), sujet };
      };
      if (venuDeLaBoite(dernier, p.etat.boite!)) {
        // Le service a répondu (le brouillon de Rhéa, relu et envoyé, ou une réponse écrite à la main) : rien à préparer
        if (connu?.etat !== "repondu" || connu.message !== dernier.id) bilan.repondus.push(`${id} ${sujet}`);
        // Leçon 7 : le brouillon de Rhéa attendait, et ce qui part n'est pas lui. L'humain l'a corrigé (ou a écrit sa propre
        // réponse) : la question, la réponse de Rhéa et la réponse envoyée deviennent une question candidate
        const envoyee = sansCitation(texteDu(dernier));
        const corrige = connu?.etat === "brouillon" && connu.brouillon && connu.question && normalise(envoyee) !== normalise(connu.brouillon.texte);
        if (corrige && p.corrige) {
          await p.corrige({ observation: connu.brouillon!.observation ?? null, question: connu.question!, proposee: connu.brouillon!.texte, envoyee });
          bilan.corriges.push(`${id} ${sujet}`);
        }
        suivre({ ...connu, etat: "repondu", ...(corrige && { corrige: true }) });
      } else if (connu?.message === dernier.id) {
        // Le fil a bougé (notre brouillon, notre libellé), mais pas de nouvelle question
        p.etat.fils[id] = { ...connu, historyId: fil.historyId };
        bilan.inchanges++;
      } else {
        const qui = expediteur(dernier);
        const salarie = await p.annuaire(qui.email);
        if (!salarie) {
          // Refus par défaut : une adresse que l'annuaire ne connaît pas ne reçoit rien de la documentation de Kalyo
          await p.client.marquer(id, [aLaMain.id], [traite.id]);
          suivre({ etat: "a-la-main", raison: "expéditeur inconnu de l'annuaire" });
          bilan.aLaMain.push(`${id} ${sujet} : expéditeur inconnu de l'annuaire`);
        } else {
          questions++;
          const question = questionDu(dernier);
          // Une action (ouvrir une demande dans l'espace RH) demande l'accord du salarié, que personne ne peut donner ici :
          // refusée. Le brouillon dira qu'elle n'est pas faite ; l'humain qui relit décidera
          let reponse: Awaited<ReturnType<Rhea["poser"]>>;
          try {
            reponse = await p.rhea.poser(salarie.matricule, question, historiqueDu(messages, p.etat.boite!), (confirmation) => {
              p.rhea.confirmer(salarie.matricule, confirmation, false).catch(() => {});
            });
          } catch (erreur) {
            // Rhéa n'a pas pu répondre à cette question (sa réponse a échoué) : notée, le fil sera repris au passage suivant.
            // Le serveur injoignable, lui, arrête le passage (ci-dessous)
            if (!(erreur instanceof ErreurDeRhea)) throw erreur;
            bilan.erreurs.push(`${id} ${sujet} : Rhéa n'a pas pu répondre (${erreur.message}), repris au passage suivant`);
            continue;
          }
          if (reponse.degradee) {
            // Aucun LLM n'a répondu : pas de brouillon fait de passages bruts ; le fil sera repris au passage suivant
            bilan.reportes.push(`${id} ${sujet} : Rhéa n'a pas pu rédiger (mode dégradé), repris au passage suivant`);
            continue;
          }
          if (reponse.sources.length === 0) {
            // Rien dans la documentation (Rhéa s'abstient), ou une réponse sans source : à un humain, sans brouillon
            await p.client.marquer(id, [aLaMain.id], [traite.id]);
            suivre({ etat: "a-la-main", matricule: salarie.matricule, question, raison: "pas de réponse sourcée dans la documentation" });
            bilan.aLaMain.push(`${id} ${sujet} : pas de réponse sourcée`);
          } else {
            const { texte, sources } = numeroter(reponse.texte, reponse.sources, p.lien);
            const corps = rediger(salarie.prenom, texte, sources, p.config.signature);
            const brouillon = await p.client.creerBrouillon(enRaw(reponseA(dernier, corps)), id);
            await p.client.marquer(id, [traite.id], [aLaMain.id]);
            suivre({ etat: "brouillon", matricule: salarie.matricule, question, brouillon: { id: brouillon.id, texte: corps, sources, ...(reponse.observation && { observation: reponse.observation }) } });
            bilan.brouillons.push(`${id} ${sujet} : brouillon ${brouillon.id}, ${sources.length} source(s)`);
          }
        }
      }
    } catch (erreur) {
      // Une erreur de ce fil (un message illisible, un refus de Gmail) n'arrête pas les autres ; une panne passagère qui
      // dure, ou le serveur de Rhéa injoignable, arrête le passage : le suivant reprendra
      // (statut 0 : Gmail n'a pas répondu dans le délai, ou le réseau a coupé ; les fils suivants n'iraient pas mieux)
      if (erreur instanceof ErreurGmail && erreur.statut > 0 && !passagere(erreur)) bilan.erreurs.push(`${id} : ${erreur.message}`);
      else throw erreur;
    }
    await p.enregistrer(p.etat);
  }
  // Un fil qui a quitté le libellé (archivé, libellé retiré) : on l'oublie, avec ce qu'on gardait de lui
  for (const id of Object.keys(p.etat.fils)) if (!vus.has(id)) delete p.etat.fils[id];
  await p.enregistrer(p.etat);
  return bilan;
}
