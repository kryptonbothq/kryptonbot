// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { DEFAULT_COMPUTER_SCREEN } from "@krypton/core";
import type { ComputerProviderDefinition } from "../../../computers/computer-provider-descriptor.js";
import { linuxComputerBrowsers } from "../../../computers/computer-provider-descriptor.js";

export const instaboxComputer: ComputerProviderDefinition = {
  capabilities: {
    browsers: linuxComputerBrowsers,
    terminal: true,
    inPlaceUpdate: true,
    forceRestart: false,
    nativeShell: false,
    runsOnUserMachine: false,
    screen: DEFAULT_COMPUTER_SCREEN,
    serverHomeMount: "never",
    serverOwnsStoredTeamHome: true,
    storedHomeIsBackup: false,
    refNamesLatestDisk: true,
    sizedUsage: true,
    remoteDiskMount: "in-guest",
  },
  env: { instaboxApiKey: { name: "INSTABOX_API_KEY", required: true } },
  settings: {
    displayName: "InstaBox",
    fields: [{ key: "apiKey", option: "instaboxApiKey", label: "API key", kind: "secret" }],
  },
  async create(opts) {
    const { InstaboxSandboxProvider } = await import("./instabox-sandbox.js");
    return new InstaboxSandboxProvider({
      apiKey: opts.instaboxApiKey!,
      onUnsafeStop: opts.onUnsafeStop,
      unreferencedMachines: opts.unreferencedMachines,
    });
  },
};
