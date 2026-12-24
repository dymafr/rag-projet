// Tests du serveur MCP de Rhéa : un client écrit à la main lui parle en JSON-RPC, par un transport en mémoire à la place
// de l'entrée et de la sortie standard. On voit passer les messages du protocole : la découverte du serveur, la liste des
// outils, un appel ; puis la poignée de main des révisions précédentes. Ni base, ni LLM. Lancement : npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { chercherDocuments } from "../src/agent/chercher.ts";
import { definirOutil } from "../src/agent/outil.ts";
import { creerServeurMcp } from "../src/mcp/serveur.ts";
import type { Resultat } from "../src/recherche/vectorielle.ts";

const faq: Resultat = { id: "FAQ-RH#2", document: "FAQ-RH", titres: ["FAQ RH de Kalyo", "Télétravail"], texte: "Jusqu'à trois jours par semaine.", score: 0.888 };
let appels = 0; const recherche = chercherDocuments(async () => { appels += 1; return [faq]; });

// Depuis la révision 2026-07-28, aucune poignée de main : chaque requête porte sa version, le client et ce qu'il sait faire
const enveloppe = (version = "2026-07-28") => ({
  _meta: {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  },
});

// Un client minimal : il envoie une requête et attend la réponse qui porte le même identifiant
async function connecter() {
  const [client, transport] = InMemoryTransport.createLinkedPair();
  serveStdio(() => creerServeurMcp([recherche], () => ({ date: "2026-10-13", profil: "salarie" as const })), { transport });
  const attentes = new Map<number, (message: any) => void>();
  client.onmessage = (message: any) => attentes.get(message.id)?.(message);
  await client.start();
  let id = 0;
  const demander = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resoudre) => {
      id += 1;
      attentes.set(id, resoudre);
      void client.send({ jsonrpc: "2.0", id, method, params });
    });
  return { client, demander, fermer: () => client.close() };
}

test("server/discover donne les versions du serveur ; tools/list ses outils, avec leur schéma et leurs annotations", async () => {
  const { demander, fermer } = await connecter();
  const decouverte = await demander("server/discover", enveloppe());
  assert.ok(decouverte.result.supportedVersions.includes("2026-07-28"));
  assert.ok(decouverte.result.capabilities.tools);
  const { result } = await demander("tools/list", enveloppe());
  assert.deepEqual(result.tools.map((t: { name: string }) => t.name), ["chercher_documents"]);
  assert.deepEqual(result.tools[0].inputSchema.required, ["requete"]);
  assert.deepEqual(result.tools[0].annotations, { readOnlyHint: true, openWorldHint: false });
  await fermer();
});

test("un appel exécute l'outil ; des arguments invalides reviennent en erreur, sans l'exécuter", async () => {
  const { demander, fermer } = await connecter();
  const bon = await demander("tools/call", { name: "chercher_documents", arguments: { requete: "télétravail" }, ...enveloppe() });
  assert.match(bon.result.content[0].text, /^<passage source="FAQ-RH#2"/);
  const mauvais = await demander("tools/call", { name: "chercher_documents", arguments: { requete: 42 }, ...enveloppe() });
  assert.deepEqual([mauvais.result?.isError, appels], [true, 1]); // refusé dans le résultat, recherche non relancée
  await fermer();
});

test("une version inconnue est refusée, avec la liste de celles que le serveur sert", async () => {
  const { demander, fermer } = await connecter();
  const { error } = await demander("tools/list", enveloppe("1900-01-01"));
  assert.ok(error.data.supported.includes("2026-07-28"));
  await fermer();
});

test("un client d'une révision précédente se connecte par la poignée de main initialize", async () => {
  const { client, demander, fermer } = await connecter();
  const init = await demander("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.deepEqual([init.result.serverInfo.name, init.result.protocolVersion], ["rhea", "2025-11-25"]);
  await client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const { result } = await demander("tools/list");
  assert.deepEqual(result.tools.map((t: { name: string }) => t.name), ["chercher_documents"]);
  await fermer();
});

test("un outil qui agit ne s'expose pas par le serveur MCP", () => {
  const action = definirOutil({ nom: "envoyer", description: "", parametres: z.object({}), aConfirmer: () => "envoyer", executer: async () => ({ texte: "" }) });
  assert.throws(() => creerServeurMcp([action], () => ({ date: "2026-10-13", profil: "salarie" as const })), /agit/);
});
