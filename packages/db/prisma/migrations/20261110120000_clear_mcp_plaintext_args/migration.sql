-- deferred
-- Deferred because the running release still reads mcp_servers.args as the
-- rollback fallback; this applies on the deploy after the one that moved the arguments into the
-- encrypted secrets. Only rows already marked hasArgs whose secret row exists are cleared, so an
-- unmoved server keeps its plaintext arguments. The column and hasArgs stay (additive, rerun-safe).
UPDATE "mcp_servers" SET "args" = '[]'::jsonb
WHERE "hasArgs" = true
  AND "secretId" IS NOT NULL
  AND "args" <> '[]'::jsonb
  AND EXISTS (SELECT 1 FROM "secrets" WHERE "secrets"."id" = "mcp_servers"."secretId");
