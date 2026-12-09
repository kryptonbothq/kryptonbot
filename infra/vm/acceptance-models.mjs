// Modified for the Krypton fork, October 2026: offline account-context DTO fixture.
// Execute in a network=none image; never installs credentials in the candidate DB.
import assert from "node:assert/strict";
import { RPCHandler } from "/app/apps/api/node_modules/@orpc/server/dist/adapters/fetch/index.mjs";
import { createRouter } from "/app/apps/api/src/router.ts";

const actor = {
  spaceId: "fixture-space",
  userId: "fixture-user",
  email: "fixture@example.test",
  isDeploymentOwner: true,
};
let reads = 0;
const credential = { provider: "openai-codex", secretId: "fixture-secret" };
const handler = new RPCHandler(
  createRouter({
    prisma: {
      userModelCredential: { findMany: async () => [credential] },
      spaceModelPreference: { findMany: async () => [{ credential }] },
      secret: { findMany: async () => [{ id: "fixture-secret", ciphertext: "fixture-only" }] },
    },
    secrets: {
      load: () =>
        JSON.stringify({
          type: "oauth",
          access: "synthetic-not-a-token",
          refresh: "synthetic-not-a-token",
          accountId: "synthetic-account",
          expires: Date.now() + 60000,
        }),
    },
    env: {
      defaultProvider: "fake",
      defaultModel: "fake",
      webOrigin: "http://localhost",
      screenProxySecret: "fixture-only",
      sandboxProvider: "fake",
    },
    codexCatalog: {
      read: async (user, account) => {
        assert.equal(user, actor.userId);
        assert.equal(account.accountId, "synthetic-account");
        reads++;
        return [
          {
            slug: "gpt-6.1-sol",
            reasoningEfforts: ["medium"],
            contextWindow: 196000,
            supportsImages: true,
            supportsFastTier: false,
          },
        ];
      },
    },
  }),
);
const { response } = await handler.handle(
  new Request("http://localhost/rpc/models/list", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ json: null }),
  }),
  { prefix: "/rpc", context: { actor } },
);
assert.equal(response.status, 200);
const payload = await response.json();
assert.equal(reads, 1);
assert.equal(
  payload.json.find((model) => model.provider === "openai-codex" && model.id === "gpt-6.1-sol")
    .contextWindow,
  196000,
);
assert.equal(
  payload.json.find((model) => model.provider === "openai" && model.id === "gpt-6.1-sol")
    .contextWindow,
  1050000,
);
console.log(JSON.stringify(payload));
