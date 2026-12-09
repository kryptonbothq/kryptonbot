// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
export { DestinationEmulator, McpEmulator } from "@krypton/adapters";

export function sessionCookieHeader(response: Response) {
  const cookies = response.headers.getSetCookie?.() ?? [];
  if (cookies.length) return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
  return response.headers.get("set-cookie")?.split(",")[0]?.split(";")[0] ?? "";
}
