// La boîte du service RH vue par Rhéa (chapitre 16, leçon 6) : les fils du libellé RH, et ce qu'elle en a fait. Un brouillon
// en attente montre la question du salarié, la réponse proposée et ses sources (avec le lien Drive) : c'est ce que l'humain
// du service RH relit dans Gmail avant d'envoyer. Un fil « pour un humain » dit pourquoi Rhéa n'a rien préparé. Réservé au
// profil rh : ce sont des questions de salariés, et les réponses qu'on va leur envoyer. Rien ne s'envoie d'ici
import { useMemo, useState } from "react";
import { useRequete } from "../api/requete.ts";
import { Bouton, Carte, EtatErreur, EtatLecon, EtatVide, Pastille, SqueletteLignes } from "../composants/elements.tsx";
import { Icone } from "../composants/Icone.tsx";
import { useServeur } from "../contextes/serveur.tsx";
import { useSession } from "../contextes/session.tsx";
import { ilYA, nombre } from "../outils/format.ts";
import { cheminDuDocument, Lien } from "../routeur.tsx";
import type { BrouillonGmail } from "../types.ts";

const ETATS: Record<BrouillonGmail["etat"], { libelle: string; ton: "info" | "alerte" | "ok"; icone: "courriel" | "alerte" | "coche" }> = {
  brouillon: { libelle: "brouillon prêt", ton: "info", icone: "courriel" },
  "a-la-main": { libelle: "pour un humain", ton: "alerte", icone: "alerte" },
  repondu: { libelle: "répondu", ton: "ok", icone: "coche" },
};

export function VueBrouillons() {
  const serveur = useServeur();
  const { matricule, fiche } = useSession();
  const rh = fiche?.role === "rh";
  const lu = useRequete<BrouillonGmail[]>(serveur.inspection && rh ? "/api/brouillons" : null, matricule);
  return (
    <div className="vue-page">
      <div className="vue-page-contenu">
        <header className="entete-de-page">
          <div className="entete-de-page-titres">
            <h1>Boîte RH</h1>
            <p>
              Les courriels du libellé RH, et ce que Rhéa en a fait&nbsp;: un brouillon de réponse dans le fil, sources comprises, qu'un humain du service relit
              et envoie depuis Gmail. Rhéa n'envoie jamais rien.
            </p>
          </div>
          {lu.etat === "ok" && (
            <Bouton icone="boucle" onClick={lu.recharger}>
              Relire
            </Bouton>
          )}
        </header>
        {serveur.inspection === false ? (
          <EtatVide icone="cadenas" titre="Inspection désactivée">
            Le serveur tourne sans le mode inspection&nbsp;: la boîte RH n'est pas lisible depuis l'interface.
          </EtatVide>
        ) : !rh ? (
          <EtatVide icone="cadenas" titre="Réservé au service RH">
            Ce sont des questions de salariés et les réponses qu'on va leur envoyer&nbsp;: choisissez un salarié du service RH, Alice Lucas (K0005) par exemple.
          </EtatVide>
        ) : lu.etat === "chargement" ? (
          <SqueletteLignes lignes={8} libelle="Chargement de la boîte RH" />
        ) : lu.etat === "erreur" ? (
          lu.erreur.routeAbsente ? (
            <EtatLecon chapitre={16} lecon={6} sujet="boîte RH">
              La boîte RH dans l'interface arrive avec la leçon 6 du chapitre 16.
            </EtatLecon>
          ) : (
            <EtatErreur message={lu.erreur.message} reessayer={lu.recharger} />
          )
        ) : lu.donnees.length === 0 ? (
          <EtatVide icone="courriel" titre="Aucun fil sous le libellé RH">
            Rhéa n'a encore rien lu&nbsp;: lancez npm run gmail -- preparer, ou planifiez la tâche gmail du travailleur.
          </EtatVide>
        ) : (
          <Fils fils={lu.donnees} />
        )}
      </div>
    </div>
  );
}

function Fils({ fils }: { fils: BrouillonGmail[] }) {
  const [choisi, choisir] = useState(() => fils.find((f) => f.etat === "brouillon")?.fil ?? fils[0].fil);
  const courant = fils.find((f) => f.fil === choisi) ?? fils[0];
  const comptes = useMemo(() => Object.fromEntries((["brouillon", "a-la-main", "repondu"] as const).map((e) => [e, fils.filter((f) => f.etat === e).length])), [fils]);
  return (
    <div className="boite-rh">
      <Carte titre="Fils" icone="courriel" actions={<span className="muet petit">{nombre(comptes.brouillon)} en attente · {nombre(comptes["a-la-main"])} pour un humain · {nombre(comptes.repondu)} répondus</span>}>
        <ul className="boite-rh-liste" role="listbox" aria-label="Fils de la boîte RH">
          {fils.map((f) => (
            <li key={f.fil} role="option" aria-selected={f.fil === courant.fil}>
              <button type="button" className={`boite-rh-fil${f.fil === courant.fil ? " actif" : ""}`} onClick={() => choisir(f.fil)}>
                <span className="boite-rh-fil-sujet">{f.sujet || "(sans sujet)"}</span>
                <span className="boite-rh-fil-meta">
                  <Pastille ton={ETATS[f.etat].ton} icone={ETATS[f.etat].icone}>
                    {ETATS[f.etat].libelle}
                  </Pastille>
                  <span className="muet petit">{f.matricule ?? "expéditeur inconnu"} · {ilYA(f.le)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Carte>
      <Detail fil={courant} />
    </div>
  );
}

function Detail({ fil }: { fil: BrouillonGmail }) {
  return (
    <Carte titre={fil.sujet || "(sans sujet)"} icone={ETATS[fil.etat].icone} actions={<span className="muet petit">{fil.matricule ? `de ${fil.matricule}` : "expéditeur inconnu"} · {ilYA(fil.le)}</span>}>
      {fil.question && (
        <section className="boite-rh-bloc">
          <h4>Question du salarié</h4>
          <blockquote className="boite-rh-question">{fil.question}</blockquote>
        </section>
      )}
      {fil.etat === "a-la-main" && (
        <div className="decision decision-abstention" role="status">
          <Icone nom="alerte" taille={18} />
          <div>
            <p className="decision-titre">Aucun brouillon&nbsp;: {fil.raison}</p>
            <p className="decision-texte">Le fil porte le libellé « RH/À traiter »&nbsp;: une personne du service y répond elle-même.</p>
          </div>
        </div>
      )}
      {fil.brouillon && (
        <section className="boite-rh-bloc">
          <h4>
            {fil.etat === "repondu" ? "Brouillon proposé par Rhéa" : "Réponse proposée, à relire dans Gmail"}
            {fil.etat === "repondu" && (
              <Pastille ton="ok" icone="coche">
                envoyé par le service RH
              </Pastille>
            )}
            {fil.corrige && (
              <Pastille ton="alerte" icone="retour" titre="La réponse envoyée diffère du brouillon : la question attend dans npm run retours">
                corrigé avant l'envoi
              </Pastille>
            )}
          </h4>
          <pre className="boite-rh-brouillon">{fil.brouillon.texte}</pre>
          {fil.brouillon.sources.length > 0 && (
            <ul className="boite-rh-sources">
              {fil.brouillon.sources.map((s) => (
                <li key={s.document}>
                  <span className="mono">[{s.numero}]</span>
                  <Lien vers={cheminDuDocument(s.document)}>{s.titre}</Lien>
                  {s.lien && (
                    <a className="lien-externe" href={s.lien} target="_blank" rel="noreferrer noopener">
                      Drive <Icone nom="externe" taille={13} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {fil.etat === "repondu" && !fil.brouillon && <p className="muet">Le service RH a répondu lui-même.</p>}
    </Carte>
  );
}
