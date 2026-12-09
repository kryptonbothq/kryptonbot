// Modified for the Krypton fork, October 2026: application identity and runtime namespace; global computer admission.
import path from "node:path";
import type Docker from "dockerode";
import { COMPUTER_IMAGE } from "./computer-spec.js";
import { admission, dataDir, docker } from "./context.js";
import { isManagedComputer } from "./supervisor-logic.js";

export async function findBotContainer(botId: string, spaceId: string) {
  const listed = await docker.listContainers({
    all: true,
    filters: {
      // Space IDs were preserved when workspaces became Spaces. Search by the
      // stable bot label, then validate either generation of the Space label.
      label: [`krypton.botId=${botId}`],
    },
  });
  for (const item of listed) {
    const container = docker.getContainer(item.Id);
    const info = await container.inspect();
    if (isKryptonContainer(info, botId, spaceId)) return container;
  }
  return undefined;
}

/** Count managed computers for a space, including legacy workspaceId / unlabeled-managed. */
export async function countSpaceContainers(spaceId: string): Promise<number> {
  // Krypton fork: the admission authority also counts pending reservations.
  return admission.countSpaceComputers(spaceId);
}

export class ComputerIdentityError extends Error {}

export async function managedContainer(id: string, botId?: string, spaceId?: string) {
  if (!botId || !spaceId) throw new ComputerIdentityError("missing computer identity");
  const container = docker.getContainer(id);
  const info = await container.inspect();
  if (!isKryptonContainer(info, botId, spaceId))
    throw new ComputerIdentityError("computer identity mismatch");
  return { container, info };
}

export function isKryptonContainer(
  info: Docker.ContainerInspectInfo,
  botId: string,
  spaceId: string,
) {
  return isManagedComputer(info, botId, spaceId, COMPUTER_IMAGE);
}

export function assertBotHomePath(homePath: string, botId: string) {
  const expected = path.join(dataDir, "homes", botId);
  if (homePath !== expected) {
    throw new Error("computer home must be the bot's home directory");
  }
}
