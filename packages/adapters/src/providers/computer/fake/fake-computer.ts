// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { DEFAULT_COMPUTER_SCREEN } from "@krypton/core";
import type { ComputerProviderDefinition } from "../../../computers/computer-provider-descriptor.js";

export const fakeComputer: ComputerProviderDefinition = {
  capabilities: {
    terminal: true,
    inPlaceUpdate: true,
    forceRestart: true,
    nativeShell: false,
    runsOnUserMachine: false,
    screen: DEFAULT_COMPUTER_SCREEN,
    serverHomeMount: "never",
    serverOwnsStoredTeamHome: false,
    storedHomeIsBackup: false,
    devSandboxes: true,
  },
  async create() {
    const { FakeSandboxProvider } = await import("./fake-sandbox.js");
    return new FakeSandboxProvider();
  },
};
