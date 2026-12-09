// Modified for the Krypton fork, October 2026: global computer admission.
import { createHash } from "node:crypto";
import type Docker from "dockerode";
import { COMPUTER_IMAGE } from "./computer-spec.js";
import { withKeyedLock } from "./supervisor-logic.js";

export class ComputerAdmissionError extends Error {
  constructor(
    message: string,
    readonly status: 429 | 503,
  ) {
    super(message);
  }
}

export function resolveActiveComputerLimit(
  value = process.env.SANDBOX_MAX_ACTIVE_COMPUTERS,
): number {
  if (value === undefined || value.trim() === "") return 2;
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) {
    throw new Error(
      "SANDBOX_MAX_ACTIVE_COMPUTERS must be a non-negative integer (0 disables the cap)",
    );
  }
  return Number(value);
}

export interface ComputerIdentity {
  botId: string;
  spaceId: string;
  targetName: string;
  targetId?: string;
}

function reservationName(botId: string, spaceId: string): string {
  return `krypton-admission-${createHash("sha256")
    .update(JSON.stringify([botId, spaceId]))
    .digest("hex")
    .slice(0, 32)}`;
}

function labelsFor(info: Docker.ContainerInspectInfo) {
  return info.Config.Labels ?? {};
}

function markerIdentity(info: Docker.ContainerInspectInfo): ComputerIdentity {
  if (!info.Config || !info.State || !info.HostConfig) {
    throw new ComputerAdmissionError("Incomplete computer reservation; retry shortly.", 503);
  }
  const labels = labelsFor(info);
  const botId = labels["krypton.reservedBotId"];
  const spaceId = labels["krypton.reservedSpaceId"];
  const targetName = labels["krypton.reservedTargetName"];
  if (
    !botId ||
    !spaceId ||
    !targetName ||
    info.Name !== `/${reservationName(botId, spaceId)}` ||
    info.State.Running ||
    info.State.Status !== "created" ||
    info.HostConfig.NetworkMode !== "none" ||
    info.HostConfig.RestartPolicy?.Name !== "no" ||
    info.HostConfig.ReadonlyRootfs !== true ||
    !info.HostConfig.SecurityOpt?.includes("no-new-privileges:true") ||
    info.HostConfig.Privileged ||
    !info.HostConfig.CapDrop?.includes("ALL") ||
    info.HostConfig.CapAdd?.length ||
    info.HostConfig.Binds?.length ||
    info.Mounts?.length
  ) {
    throw new ComputerAdmissionError(
      "Invalid computer reservation; operator recovery required.",
      503,
    );
  }
  return { botId, spaceId, targetName, targetId: labels["krypton.reservedTargetId"] || undefined };
}

function sameTarget(marker: ComputerIdentity, target: ComputerIdentity): boolean {
  return (
    marker.botId === target.botId &&
    marker.spaceId === target.spaceId &&
    marker.targetName === target.targetName &&
    (!marker.targetId || marker.targetId === target.targetId)
  );
}

function isActive(info: Docker.ContainerInspectInfo): boolean {
  // Created may be an in-flight start whose response was lost across restart.
  const restart = info.HostConfig?.RestartPolicy?.Name;
  return (
    Boolean(restart && restart !== "no") ||
    info.State.Running ||
    info.State.Restarting ||
    info.State.Paused ||
    (info.State.Status !== "exited" && info.State.Status !== "dead")
  );
}

/** One authority per Docker daemon. Lock order: bot → global → space → screen.
 * Holding this lock until Docker settles also reserves every pending start.
 * Never release it on client disconnect: Docker may still complete the start.
 */
export class ComputerAdmission {
  private readonly locks = new Map<string, Promise<unknown>>();
  constructor(
    private readonly docker: Docker,
    private readonly limit: number,
  ) {}

  withLifecycle<T>(task: () => Promise<T>): Promise<T> {
    return withKeyedLock(this.locks, "global", task);
  }

  private async inventory() {
    try {
      const targets: Docker.ContainerInspectInfo[] = [];
      const markers: ComputerIdentity[] = [];
      for (const item of await this.docker.listContainers({ all: true })) {
        const info = await this.docker.getContainer(item.Id).inspect();
        if (!info.Config || !info.State) throw new Error("incomplete inventory");
        if (labelsFor(info)["krypton.admission"] === "reserved") markers.push(markerIdentity(info));
        else if (
          labelsFor(info)["krypton.managed"] === "true" ||
          info.Config.Image === COMPUTER_IMAGE
        )
          targets.push({ ...info, Id: item.Id });
      }
      const reservations = markers.map((identity) => {
        const target = targets.find((info) =>
          identity.targetId
            ? info.Id === identity.targetId
            : info.Name === `/${identity.targetName}`,
        );
        if (
          target &&
          (labelsFor(target)["krypton.botId"] !== identity.botId ||
            (labelsFor(target)["krypton.spaceId"] ?? labelsFor(target)["krypton.workspaceId"]) !==
              identity.spaceId)
        )
          throw new Error("reservation ownership mismatch");
        return { identity, target };
      });
      return { targets, reservations };
    } catch {
      throw new ComputerAdmissionError("Computer inventory unavailable; retry shortly.", 503);
    }
  }

  /** Must run under withLifecycle, before a start or replacement. */
  async assertCapacity(identity: ComputerIdentity): Promise<void> {
    const { targets, reservations } = await this.inventory();
    let active = 0;
    let ownsSlot = false;
    for (const info of targets) {
      if (isActive(info)) {
        active++;
        if (info.Id === identity.targetId) ownsSlot = true;
      }
    }
    for (const reservation of reservations) {
      // Only deduplicate a validated marker/target pair, never actual computers.
      if (!reservation.target || !isActive(reservation.target)) active++;
      if (sameTarget(reservation.identity, identity)) ownsSlot = true;
    }
    if (this.limit > 0 && active - Number(ownsSlot) >= this.limit) {
      throw new ComputerAdmissionError(
        `Active computer limit reached (max: ${this.limit}); stop a computer and retry.`,
        429,
      );
    }
  }

  /** Space caps include stopped computers and uncertain provisioning too. */
  async countSpaceComputers(spaceId: string, retry?: ComputerIdentity): Promise<number> {
    const { targets, reservations } = await this.inventory();
    let count = targets.filter(
      (info) =>
        (labelsFor(info)["krypton.spaceId"] ?? labelsFor(info)["krypton.workspaceId"]) === spaceId,
    ).length;
    for (const reservation of reservations) {
      if (reservation.identity.spaceId !== spaceId || reservation.target) continue;
      if (!retry || !sameTarget(reservation.identity, retry)) count++;
    }
    return count;
  }

  private async reservation(identity: ComputerIdentity): Promise<Docker.Container | undefined> {
    const marker = this.docker.getContainer(reservationName(identity.botId, identity.spaceId));
    let info: Docker.ContainerInspectInfo;
    try {
      info = await marker.inspect();
    } catch (error) {
      if ((error as { statusCode?: number })?.statusCode === 404) return undefined;
      throw new ComputerAdmissionError("Computer reservation unavailable; retry shortly.", 503);
    }
    if (
      labelsFor(info)["krypton.admission"] !== "reserved" ||
      !sameTarget(markerIdentity(info), identity)
    ) {
      throw new ComputerAdmissionError(
        "Computer reservation identity mismatch; operator recovery required.",
        503,
      );
    }
    return marker;
  }

  /** Confirm durable metadata BEFORE sending a potentially ambiguous create/start. */
  async reserve(identity: ComputerIdentity): Promise<void> {
    if (await this.reservation(identity)) return;
    try {
      const marker = await this.docker.createContainer({
        name: reservationName(identity.botId, identity.spaceId),
        Image: COMPUTER_IMAGE,
        User: "1000:1000",
        Cmd: ["/bin/false"],
        Labels: {
          "krypton.admission": "reserved",
          "krypton.reservedBotId": identity.botId,
          "krypton.reservedSpaceId": identity.spaceId,
          "krypton.reservedTargetName": identity.targetName,
          ...(identity.targetId ? { "krypton.reservedTargetId": identity.targetId } : {}),
        },
        HostConfig: {
          NetworkMode: "none",
          CapDrop: ["ALL"],
          Privileged: false,
          SecurityOpt: ["no-new-privileges:true"],
          ReadonlyRootfs: true,
          RestartPolicy: { Name: "no" },
          Memory: 6 * 1024 ** 2,
          MemorySwap: 6 * 1024 ** 2,
          NanoCpus: 100_000_000,
          PidsLimit: 1,
        },
      });
      markerIdentity(await marker.inspect());
    } catch {
      throw new ComputerAdmissionError(
        "Computer reservation could not be confirmed; retry shortly.",
        503,
      );
    }
  }

  async start(container: Docker.Container, identity: ComputerIdentity): Promise<void> {
    await this.reserve(identity);
    try {
      await container.start();
    } catch (error) {
      // Docker returns 304 for an already-running retry. Transport failures keep
      // the marker: an exited inspection cannot disprove an in-flight start.
      if ((error as { statusCode?: number })?.statusCode !== 304) throw error;
    }
    await this.confirmRunning(container, identity);
  }

  async confirmRunning(container: Docker.Container, identity: ComputerIdentity): Promise<void> {
    const info = await container.inspect();
    if (!info.State.Running)
      throw new ComputerAdmissionError(
        "Computer start could not be confirmed; retry shortly.",
        503,
      );
    if (info.HostConfig?.RestartPolicy?.Name !== "no") {
      await container.stop({ t: 1 });
      throw new ComputerAdmissionError("Computer restart policy was not applied by Docker.", 503);
    }
    await this.releaseAfterRemoval(identity);
  }

  /** Caller has either confirmed target running or successfully removed its ID. */
  async releaseAfterRemoval(identity: ComputerIdentity): Promise<void> {
    const marker = await this.reservation(identity);
    if (marker) {
      try {
        await marker.remove();
      } catch {
        throw new ComputerAdmissionError(
          "Computer reservation cleanup unavailable; retry shortly.",
          503,
        );
      }
    }
  }
}
