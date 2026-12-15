// Les sources de Rhéa (chapitre 16, leçon 6) : d'où viennent ses documents, et à quel point ils sont frais. Le dossier Google
// Drive synchronisé, fichier par fichier (niveau d'accès traduit de ses droits, dernière modification dans Drive, lecture par
// Rhéa, lien), le dernier passage sur Drive et sur la boîte RH, et les tâches que le travailleur refait à intervalle régulier.
// Ce que montre la vue dépend du salarié connecté : un fichier réservé n'apparaît qu'à ceux qui peuvent le lire
import { useMemo } from "react";
import { useRequete } from "../api/requete.ts";
import { Bouton, Carte, EtatErreur, EtatLecon, EtatVide, Pastille, SqueletteLignes } from "../composants/elements.tsx";
import { Icone } from "../composants/Icone.tsx";
import { PastilleAcces } from "../composants/PastilleAcces.tsx";
import { useServeur } from "../contextes/serveur.tsx";
import { useSession } from "../contextes/session.tsx";
import { duree as formaterDuree, ilYA, nombre, pluriel } from "../outils/format.ts";
import { changerParametres, cheminDuDocument, Lien, useAdresse } from "../routeur.tsx";
import type { EtatDesSources, FichierDeLaSource, TachePlanifiee } from "../types.ts";

const NOMS_DES_TACHES: Record<string, string> = { drive: "Suivre Drive", gmail: "Boîte RH", reindexer: "Réindexer" };

export function VueSources() {
  const serveur = useServeur();
  const { matricule, fiche } = useSession();
  const lu = useRequete<EtatDesSources>(serveur.inspection ? "/api/sources" : null, matricule);
  return (
    <div className="vue-page">
      <div className="vue-page-contenu">
        <header className="entete-de-page">
          <div className="entete-de-page-titres">
            <h1>Sources</h1>
            <p>
              Le dossier Google Drive que Rhéa synchronise, et la boîte du service RH où elle prépare des brouillons. Chaque fichier garde le niveau d'accès tiré de
              ses droits dans Drive&nbsp;: {fiche ? `${fiche.prenom} ne voit ici que ce que son profil peut lire.` : "vous ne voyez ici que ce que votre profil peut lire."}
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
            Le serveur tourne sans le mode inspection&nbsp;: l'état de ses sources n'est pas lisible depuis l'interface.
          </EtatVide>
        ) : lu.etat === "chargement" ? (
          <SqueletteLignes lignes={8} libelle="Chargement des sources" />
        ) : lu.etat === "erreur" ? (
          lu.erreur.routeAbsente ? (
            <EtatLecon chapitre={16} lecon={6} sujet="sources">
              L'état des sources dans l'interface arrive avec la leçon 6 du chapitre 16.
            </EtatLecon>
          ) : (
            <EtatErreur message={lu.erreur.message} reessayer={lu.recharger} />
          )
        ) : (
          <Contenu sources={lu.donnees} />
        )}
      </div>
    </div>
  );
}

function Contenu({ sources }: { sources: EtatDesSources }) {
  const { drive, gmail, taches } = sources;
  if (!drive && !gmail) {
    return (
      <EtatVide icone="dossier" titre="Aucune source branchée">
        Lancez une première synchronisation (npm run drive -- synchroniser) ou un passage sur la boîte RH (npm run gmail -- preparer)&nbsp;: leur état apparaîtra ici.
      </EtatVide>
    );
  }
  return (
    <>
      <div className="tuiles">
        <Tuile libelle="Drive" valeur={drive?.dernier ? ilYA(drive.dernier.quand) : "–"} detail={drive?.dernier ? `dernier passage (${drive.dernier.type === "suivre" ? "changements" : "complet"})` : "jamais synchronisé"} />
        <Tuile libelle="Fichiers lisibles" valeur={nombre(drive?.fichiers.filter((f) => f.acces).length ?? 0)} detail={drive && drive.ecartes > 0 ? `${pluriel(drive.ecartes, "écarté")} par Rhéa` : "aucun écarté"} />
        <Tuile libelle="Boîte RH" valeur={gmail?.dernier ? ilYA(gmail.dernier.quand) : "–"} detail={gmail?.boite ?? "pas encore lue"} />
        <Tuile libelle="Brouillons en attente" valeur={nombre(gmail?.brouillons ?? 0)} detail={gmail ? `${pluriel(gmail.aLaMain, "fil")} pour un humain` : "–"} alerte={(gmail?.aLaMain ?? 0) > 0} />
      </div>
      {drive && <PassagesEtTaches drive={drive} gmail={gmail} taches={taches} />}
      {drive && <FichiersDrive fichiers={drive.fichiers} />}
    </>
  );
}

function Tuile({ libelle, valeur, detail, alerte }: { libelle: string; valeur: string; detail: string; alerte?: boolean }) {
  return (
    <div className={`tuile${alerte ? " alerte" : ""}`}>
      <span className="tuile-libelle">{libelle}</span>
      <span className="tuile-valeur">{valeur}</span>
      <span className="tuile-detail">{detail}</span>
    </div>
  );
}

function PassagesEtTaches({ drive, gmail, taches }: { drive: NonNullable<EtatDesSources["drive"]>; gmail: EtatDesSources["gmail"]; taches: TachePlanifiee[] }) {
  const d = drive.dernier;
  return (
    <div className="sources-grille">
      <Carte titre="Synchronisations" icone="boucle">
        <ul className="sources-passages">
          <li>
            <Icone nom="dossier" taille={16} />
            <div>
              <p className="fort">Google Drive {d ? `· ${d.type === "suivre" ? "changements suivis" : "synchronisation complète"} ${ilYA(d.quand)}` : "· jamais synchronisé"}</p>
              {d && (
                <p className="muet petit">
                  {d.ajoutes} ajouté(s), {d.modifies} modifié(s), {d.retires} retiré(s), {d.refuses} écarté(s) par leurs droits{d.erreurs ? `, ${d.erreurs} erreur(s)` : ""} · {formaterDuree(d.duree_ms)}
                </p>
              )}
              <p className="muet petit">
                {drive.repere ? "Repère des changements pris : seuls les changements sont relus" : "Pas encore de repère des changements"}
                {drive.notifications ? ` · notifications de Drive jusqu'au ${new Date(drive.notifications).toLocaleString("fr-FR")}` : ""}
              </p>
            </div>
          </li>
          <li>
            <Icone nom="courriel" taille={16} />
            <div>
              <p className="fort">Boîte RH {gmail?.dernier ? `· lue ${ilYA(gmail.dernier.quand)}` : "· pas encore lue"}</p>
              {gmail?.dernier && (
                <p className="muet petit">
                  {pluriel(gmail.dernier.brouillons, "brouillon préparé", "brouillons préparés")}, {gmail.dernier.aLaMain} pour un humain{gmail.dernier.reportes ? `, ${gmail.dernier.reportes} reporté(s)` : ""} · {formaterDuree(gmail.dernier.duree_ms)}
                </p>
              )}
            </div>
          </li>
        </ul>
      </Carte>
      <Carte titre="Tâches planifiées" icone="horloge" actions={<span className="muet petit">le travailleur les refait seul</span>}>
        {taches.length === 0 ? (
          <p className="muet">Aucune tâche planifiée&nbsp;: npm run tache -- drive, et npm run tache -- gmail.</p>
        ) : (
          <table className="tableau">
            <thead>
              <tr>
                <th scope="col">Tâche</th>
                <th scope="col">Dernière</th>
                <th scope="col">Prochaine</th>
                <th scope="col">État</th>
              </tr>
            </thead>
            <tbody>
              {taches.map((t) => (
                <tr key={t.type}>
                  <th scope="row">{NOMS_DES_TACHES[t.type] ?? t.type}</th>
                  <td>{t.derniere ? ilYA(t.derniere) : "–"}</td>
                  <td>{t.prochaine ? ilYA(t.prochaine) : "–"}</td>
                  <td>
                    {t.echecs > 0 || t.erreur ? (
                      <Pastille ton="erreur" icone="alerte" titre={t.erreur ?? undefined}>
                        {t.echecs > 0 ? pluriel(t.echecs, "échec") : "nouvel essai prévu"}
                      </Pastille>
                    ) : (
                      <Pastille ton="ok" icone="coche">
                        ok
                      </Pastille>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Carte>
    </div>
  );
}

function FichiersDrive({ fichiers }: { fichiers: FichierDeLaSource[] }) {
  const { parametres } = useAdresse();
  const filtre = parametres.get("filtre") ?? "";
  const visibles = useMemo(() => fichiers.filter((f) => (filtre === "ecartes" ? !f.acces : filtre === "lus" ? f.acces : true)), [fichiers, filtre]);
  const ecartes = fichiers.filter((f) => !f.acces).length;
  return (
    <Carte
      titre={`Dossier Drive · ${pluriel(fichiers.length, "fichier")}`}
      icone="dossier"
      actions={
        ecartes > 0 && (
          <div className="segments" role="radiogroup" aria-label="Fichiers">
            {[["", "tous"], ["lus", "dans Rhéa"], ["ecartes", "écartés"]].map(([valeur, libelle]) => (
              <button key={valeur} type="button" role="radio" aria-checked={filtre === valeur} className={filtre === valeur ? "actif" : undefined} onClick={() => changerParametres({ filtre: valeur })}>
                {libelle}
              </button>
            ))}
          </div>
        )
      }
    >
      {visibles.length === 0 ? (
        <p className="muet">Aucun fichier.</p>
      ) : (
        <div className="tableau-defilant">
          <table className="tableau tableau-sources">
            <thead>
              <tr>
                <th scope="col">Fichier</th>
                <th scope="col">Accès dans Rhéa</th>
                <th scope="col">Modifié dans Drive</th>
                <th scope="col">Lu par Rhéa</th>
                <th scope="col">
                  <span className="visuellement-cache">Lien</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => (
                <tr key={f.document} className={f.acces ? undefined : "ecarte"}>
                  <td>
                    <span className="source-fichier-nom">{f.nom}</span>
                    {f.acces ? (
                      <Lien vers={cheminDuDocument(f.document)} className="mono petit">
                        {f.document}
                      </Lien>
                    ) : (
                      <span className="petit muet">écarté&nbsp;: {f.refus}</span>
                    )}
                  </td>
                  <td>{f.acces ? <PastilleAcces acces={f.acces} /> : <Pastille ton="erreur" icone="interdit">hors de Rhéa</Pastille>}</td>
                  <td title={f.modifie ?? undefined}>{f.modifie ? ilYA(f.modifie) : "–"}</td>
                  <td title={f.lu ?? undefined}>{f.lu ? `${ilYA(f.lu)} · v${f.version}` : "–"}</td>
                  <td>
                    <a className="lien-externe" href={f.lien} target="_blank" rel="noreferrer noopener">
                      Ouvrir dans Drive <Icone nom="externe" taille={13} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Carte>
  );
}
