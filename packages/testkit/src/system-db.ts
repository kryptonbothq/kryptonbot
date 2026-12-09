// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
// Integration suites connect as the runtime login, so their own fixtures and
// assertions run through this system-scoped client.
export { asSystem } from "@krypton/db";
