// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
/** This bundle's build id (`YYYYMMDDHHMMSS`); empty on the dev server, which turns the handshake off. */
export const CLIENT_BUILD = import.meta.env.KRYPTON_BUILD ?? "";
