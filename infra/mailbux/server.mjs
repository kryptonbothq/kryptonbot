// Added for the Krypton fork, November 2026: the Mailbux gateway. It serves Mailbux mailboxes
// (/mailbux/*, mailbox.mjs) and the Mailbux Management API (/mailbux-management/*, management.mjs).
// Run with infra/compose/docker-compose.mailbux.yml. It holds no credential: each call carries its own.
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { HttpError, send } from "../memory/gate/gate.mjs";
import { createMailbux } from "./mailbox.mjs";
import { createMailboxManagement } from "./management.mjs";
import { createLimiter, LIMITS } from "./shared.mjs";

/** The route (req, res, url) for both Mailbux apps. */
export function createMailboxRoute({
  fetchFn = fetch,
  log = console.log,
  now = Date.now,
  apiUrl = process.env.KRYPTON_API_INTERNAL_URL ?? "",
} = {}) {
  const allow = createLimiter(now);
  const mailbox = createMailbux({ fetchFn, log, now, allow, sendLimit: LIMITS.sends.max });
  const management = createMailboxManagement({
    fetchFn,
    log,
    now,
    allow,
    apiUrl: apiUrl.replace(/\/+$/, ""),
  });
  return (req, res, url) =>
    url.pathname.startsWith("/mailbux-management/")
      ? management(req, res, url)
      : mailbox(req, res, url);
}

/** A complete request handler: the route plus /healthz and error handling. */
export function createMailboxServer(options = {}) {
  const route = createMailboxRoute(options);
  const log = options.log ?? console.log;
  return async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://gateway");
      if (url.pathname === "/healthz") return send(res, 200, "ok\n");
      if (!url.pathname.startsWith("/mailbux/") && !url.pathname.startsWith("/mailbux-management/"))
        return send(res, 404, { error: "Not found" });
      await route(req, res, url);
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      log(`krypton-mailbux: request failed: ${error?.name ?? "Error"}`);
      if (!res.headersSent) send(res, 502, { error: "Mailbux gateway is unavailable" });
    }
  };
}

export function start(env = process.env) {
  // Deliberately no Mailbux host settings from env: the hosts are code constants.
  const server = createServer(createMailboxServer({ apiUrl: env.KRYPTON_API_INTERNAL_URL ?? "" }));
  server.headersTimeout = 20_000;
  server.requestTimeout = 180_000;
  server.listen(Number(env.GATEWAY_PORT ?? 8792), "0.0.0.0");
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
