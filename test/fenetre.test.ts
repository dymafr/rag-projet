// Tests de la fenêtre de contexte d'Ollama (chapitre 16) : une réponse qui a rempli la fenêtre est coupée, même avec le
// statut « completed » ; une question trop longue est refusée par Ollama (400). Les deux deviennent une erreur qui dit
// quoi faire. Mesuré le 15/12/2026 avec Ollama 0.40.22 et gemma4:e4b : 4 096 jetons par défaut, une question de l'agent
// à 4 221. Lancement : npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import OpenAI from "openai";

// La configuration se lit à l'import : un fournisseur factice, comme dans droits.test.ts
Object.assign(process.env, { LLM_PROVIDER: "ollama", LLM_MODEL: "factice", EMBEDDING_PROVIDER: "transformers", EMBEDDING_MODEL: "factice", DATABASE_URL: "postgres://factice@localhost/factice" });
const { conseilSiErreurOllama } = await import("../src/generation/generateur.ts");
const { FenetreDepassee, fenetreDOllama, verifierFenetre } = await import("../src/ollama.ts");

test("une réponse qui atteint la fenêtre est refusée ; une réponse qui tient passe", () => {
  assert.throws(() => verifierFenetre({ entree: 4000, sortie: 96 }, 4096), (e: unknown) => e instanceof FenetreDepassee && /fenêtre de contexte d'Ollama est pleine \(4000 jetons de question et 96 de réponse pour 4096\)/.test(e.message) && /OLLAMA_CONTEXT_LENGTH=32768/.test(e.message));
  assert.doesNotThrow(() => verifierFenetre({ entree: 4221, sortie: 142 }, 32768));
  assert.doesNotThrow(() => verifierFenetre({ entree: 4000, sortie: 50 }, 4096));
  assert.doesNotThrow(() => verifierFenetre({ entree: 9000, sortie: 10 }, null)); // fenêtre inconnue : on ne bloque pas
});

test("la fenêtre se lit dans /api/ps, pour le modèle chargé ; Ollama muet ou modèle absent : inconnue", async (t) => {
  const appels: string[] = [];
  const ollama = http.createServer((req, res) => {
    appels.push(req.url ?? "");
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ models: [{ name: "gemma4:e4b", model: "gemma4:e4b", context_length: 4096 }, { name: "mistral:latest", model: "mistral:latest", context_length: 8192 }] }));
  });
  await new Promise<void>((pret) => ollama.listen(0, "127.0.0.1", pret));
  t.after(() => ollama.close());
  const adresse = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;
  const avertissements: unknown[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => void avertissements.push(args.join(" ")));
  assert.equal(await fenetreDOllama("gemma4:e4b", adresse), 4096);
  assert.equal(await fenetreDOllama("gemma4:e4b", adresse), 4096); // gardée une minute : une seule lecture
  assert.equal(appels.length, 1);
  assert.match(String(avertissements[0]), /fenêtre de 4096 jetons/);
  assert.equal(await fenetreDOllama("mistral", adresse), 8192); // sans étiquette : « latest », comme Ollama
  assert.equal(await fenetreDOllama("qwen3:8b", adresse), null);
  assert.equal(await fenetreDOllama("gemma4:e4b-x", "http://127.0.0.1:9"), null);
});

test("le refus d'Ollama pour une question trop longue dit d'agrandir la fenêtre, pas de vérifier qu'Ollama est lancé", () => {
  const refus = new OpenAI.BadRequestError(400, { message: "request (4221 tokens) exceeds the available context size (4096 tokens), try increasing it" }, undefined, new Headers());
  assert.throws(() => conseilSiErreurOllama(refus), (e: unknown) => e instanceof FenetreDepassee && /4221 tokens/.test(e.message) && /OLLAMA_CONTEXT_LENGTH/.test(e.message) && !/est-il lancé/.test(e.message));
  const absent = new OpenAI.NotFoundError(404, { message: "model 'x' not found" }, undefined, new Headers());
  assert.throws(() => conseilSiErreurOllama(absent), /Ollama est-il lancé/);
});
