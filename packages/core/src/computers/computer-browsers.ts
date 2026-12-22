// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { ComputerBrowser } from "@krypton/contracts";

export const linuxComputerBrowsers = [
  { id: "camouwolf", name: "Camouwolf", experimental: true },
] as const satisfies readonly { id: ComputerBrowser; name: string; experimental?: boolean }[];
