// Connexion à PostgreSQL, avec la prise en charge du type vector de pgvector
import pg from "pg";
import pgvector from "pgvector/pg";
import { config } from "./config.ts";

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  // À chaque nouvelle connexion, le client apprend à lire les types de pgvector (pour écrire un vecteur : pgvector.toSql).
  // Et une recherche filtrée qui passe par l'index HNSW continue de le parcourir tant qu'il lui manque des résultats,
  // dans l'ordre exact des distances, jusqu'à 20 000 lignes lues (la limite par défaut). pgvector le fait de lui-même
  // depuis sa version 1.0 ; on le demande quand même, pour ne pas dépendre de la version de l'extension : avant la 1.0,
  // comme dans PGlite, le réglage vaut off, et le filtre ne s'applique alors qu'aux premiers candidats de l'index
  // (40 par défaut) : il peut rester moins de k résultats
  onConnect: async (client) => {
    await pgvector.registerTypes(client);
    await client.query("SET hnsw.iterative_scan = strict_order");
  },
});
