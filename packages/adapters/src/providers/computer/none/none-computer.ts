// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { DEFAULT_COMPUTER_SCREEN } from "@krypton/core";
import type { ComputerProviderDefinition } from "../../../computers/computer-provider-descriptor.js";
import { NoneSandboxProvider } from "./none-sandbox.js";

export const noneComputer: ComputerProviderDefinition = {
  capabilities: {
    terminal: false,
    inPlaceUpdate: false,
    forceRestart: false,
    nativeShell: false,
    runsOnUserMachine: false,
    screen: DEFAULT_COMPUTER_SCREEN,
    serverHomeMount: "never",
    serverOwnsStoredTeamHome: false,
    storedHomeIsBackup: false,
    unavailable: true,
  },
  async create() {
    return new NoneSandboxProvider();
  },
};
