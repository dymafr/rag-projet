// Trier les questions que les salariés ont transmises avec un retour négatif (chapitre 16, leçon 7), et les brouillons Gmail
// que le service RH a corrigés avant de les envoyer, et en faire des cas du jeu de travail. Chaque décision est humaine : on lit la question, ce que Rhéa a fait, le commentaire ; on écrit la
// réponse de référence et ses documents, ou on écarte la question. Puis on remesure (npm run eval:production)
// Lancement : npm run retours                         les questions à trier
//             npm run retours -- retenir 4 --type un-passage --reponse "…" --documents POL-CA-01 --par "Erwan"
//               [--passages "POL-CA-01#6=2,FAQ-RH#4=1"] [--attendu "3 jours"] [--question "la question reformulée"]
//             npm run retours -- ecarter 5 --raison "doublon de Q12"
import { parseArgs } from "node:util";
import { pool } from "../db.ts";
import { JEU_DE_TRAVAIL, lireJeuProduction, TYPES, type TypeDeQuestion } from "../eval/production.ts";
import { ajouterAuJeu, casDuCandidat } from "../eval/retours.ts";
import { aTrier, decider } from "../observabilite/candidats.ts";
import { creerObservations } from "../observabilite/observations.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    type: { type: "string" },
    reponse: { type: "string" },
    documents: { type: "string" },
    passages: { type: "string" },
    attendu: { type: "string", multiple: true },
    question: { type: "string" },
    par: { type: "string" },
    raison: { type: "string" },
  },
});
const [commande = "lister", numero] = positionals;
// Une réponse sur une ligne, coupée à 300 caractères : la liste se lit d'un coup d'œil (la question entière reste dans la base)
const resume = (texte: string | null) => (texte ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
await creerObservations(pool); // les observations, les retours et les questions candidates

try {
  if (commande === "lister") {
    const { rows } = await pool.query<{ negatifs: number }>("SELECT count(*)::int AS negatifs FROM retours WHERE note = -1 AND horodatage > now() - interval '30 days'");
    const candidats = await aTrier(pool);
    console.log(`${rows[0].negatifs} retour(s) négatif(s) ces 30 derniers jours ; ${candidats.length} question(s) transmise(s), à trier\n`);
    for (const c of candidats) {
      const score = c.meilleur_score === null ? "" : `, meilleur score ${c.meilleur_score.toFixed(2).replace(".", ",")}`;
      const sources = c.citees.length ? `sources citées : ${c.citees.join(", ")}` : "aucune source citée";
      if (c.origine === "gmail") {
        console.log(`#${c.id}  ${c.jour}  boîte RH : brouillon corrigé avant l'envoi${c.statut ? `, Rhéa : ${c.statut}${score} ; ${sources}` : ""}`);
        console.log(`    « ${c.question} »`);
        console.log(`    proposé par Rhéa : « ${resume(c.proposee)} »`);
        console.log(`    envoyé par le service RH : « ${resume(c.envoyee)} »`);
        continue;
      }
      console.log(`#${c.id}  ${c.jour}  ${c.profil ?? "profil inconnu"}  Rhéa : ${c.statut ?? "observation effacée"}${score} ; ${sources}`);
      console.log(`    « ${c.question} »`);
      if (c.commentaire) console.log(`    commentaire : « ${c.commentaire} »`);
    }
  } else if (commande === "retenir") {
    if (!values.par) throw new Error("--par : qui a vérifié la réponse de référence (un cas se valide par un humain)");
    if (!values.type || !(TYPES as readonly string[]).includes(values.type)) throw new Error(`--type parmi : ${TYPES.join(", ")}`);
    const passages = values.passages
      ? Object.fromEntries(values.passages.split(",").map((p) => {
          const [id, note] = p.split("=");
          if (note !== "1" && note !== "2") throw new Error(`--passages : ${p}, attendu ID#n=2 (il répond) ou =1 (il aide)`);
          return [id.trim(), Number(note) as 1 | 2];
        }))
      : undefined;
    const { questions } = await lireJeuProduction(JEU_DE_TRAVAIL);
    const candidat = (await aTrier(pool)).find((c) => c.id === Number(numero));
    if (!candidat) throw new Error(`Pas de question #${numero} à trier (npm run retours)`);
    // Le cas se construit et se valide avant que la question quitte la file : une erreur ne la perd pas
    const cas = casDuCandidat(candidat, {
      type: values.type as TypeDeQuestion,
      reponse: values.reponse,
      documents: values.documents?.split(",").map((d) => d.trim()) ?? [],
      passages,
      attendu: values.attendu,
      question: values.question,
      par: values.par,
    }, questions);
    await ajouterAuJeu(cas);
    await decider(pool, candidat.id);
    console.log(`${cas.id} ajouté au jeu de travail (${JEU_DE_TRAVAIL}) ; la question a quitté la file.`);
    console.log(`Vérifier puis remesurer : npm run eval:jeu, puis npm run eval:production -- --questions ${cas.id}`);
  } else if (commande === "ecarter") {
    if (!values.raison) throw new Error("--raison : pourquoi cette question n'entre pas dans le jeu (doublon, hors sujet…)");
    const candidat = await decider(pool, Number(numero));
    if (!candidat) throw new Error(`Pas de question #${numero} à trier`);
    console.log(`#${candidat.id} écartée (${values.raison}) et effacée.`);
  } else {
    throw new Error("Attendu : npm run retours [-- retenir <n> … | ecarter <n> --raison …]");
  }
} finally {
  await pool.end();
}
