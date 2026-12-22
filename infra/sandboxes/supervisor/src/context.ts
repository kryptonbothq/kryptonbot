// Modified for the Krypton fork, October 2026: application identity and runtime namespace; computer home self-heal.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uploadSizeFromEnv } from "@krypton/core";
import { loadRootEnv } from "@krypton/core/node/load-root-env";
import { resolveSupervisorToken } from "@krypton/core/node/secrets-guard";
import Docker from "dockerode";
import { ComputerAdmission, resolveActiveComputerLimit } from "./computer-admission.js";
import { resolveComputerGpu } from "./computer-gpu.js";
import { computerImageEnsurer } from "./computer-image.js";
import {
  assertComputerMountSources,
  COMPUTER_IMAGE,
  resolveComputerBrowserProxyPacUrl,
  resolveComputerComputeGpus,
  resolveComputerDns,
  resolveComputerEgressMode,
  resolveComputerMounts,
  resolveScreenNetworkMode,
  resolveTeamScreenLimit,
} from "./computer-spec.js";
import { resolveComputerSubnets } from "./computer-subnets.js";
import {
  createHomeSelfHeal,
  HOME_REPAIR_COOLDOWN_MS,
  homeSelfHealEnabled,
  runHomeRepairContainer,
} from "./home-repair.js";

loadRootEnv();

const dockerSocketPath = resolveDockerSocketPath();
export const docker = new Docker({
  ...(dockerSocketPath ? { socketPath: dockerSocketPath } : {}),
  timeout: 30_000,
});
// Krypton fork: one global admission authority per Docker daemon (computer-admission.ts).
export const admission = new ComputerAdmission(docker, resolveActiveComputerLimit());
const computerContext =
  process.env.KRYPTON_COMPUTER_CONTEXT ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../computer");
export const ensureComputerImage = computerImageEnsurer(docker, COMPUTER_IMAGE, computerContext);
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
export const dataDir = path.resolve(repositoryRoot, process.env.DATA_DIR ?? "./data");
export let supervisorInfo: Docker.ContainerInspectInfo | undefined;
export const supervisorToken = resolveSupervisorToken(process.env);
export const screenNetworkMode = resolveScreenNetworkMode(process.env.SANDBOX_SCREEN_NETWORK);
export const computerEgressSetting = resolveComputerEgressMode();
if (computerEgressSetting === "restricted" && screenNetworkMode === "internal") {
  throw new Error(
    "Restricted computer egress requires dedicated networks; SANDBOX_SCREEN_NETWORK=internal is unsupported",
  );
}
export const computerDns = resolveComputerDns();
// Krypton fork: repairs uid-owned permission drift in a home once per cooldown; see docs/computer-runtime.md.
export const assertHomeUsable = createHomeSelfHeal({
  enabled: homeSelfHealEnabled(),
  cooldownMs: HOME_REPAIR_COOLDOWN_MS,
  repair: (target) => runHomeRepairContainer(docker, COMPUTER_IMAGE, target),
});
export const computerSubnets = resolveComputerSubnets();
export const computerComputeGpus = resolveComputerComputeGpus();
export const computerBrowserProxyPacUrl = resolveComputerBrowserProxyPacUrl();
export const computerMounts = resolveComputerMounts(undefined, [dataDir, dockerSocketPath]);
// Docker follows symlinks in a bind source, so also check where a locally visible source points.
assertComputerMountSources(
  computerMounts.map((mount) => ({
    ...mount,
    source: existsSync(mount.source) ? realpathSync(mount.source) : mount.source,
  })),
  [dataDir, dockerSocketPath],
);
// A configured render node the supervisor cannot see or verify stops it here, at startup.
export const computerGpu = resolveComputerGpu();
export const teamScreenLimit = resolveTeamScreenLimit();
// Host-run supervisors on Docker Desktop (macOS/Windows) cannot reach container
// IPs, so computer control must use a published loopback port instead.
export const controlViaLoopback = process.env.SANDBOX_CONTROL_VIA_LOOPBACK === "true";
export const maxUploadSizeBytes = uploadSizeFromEnv(process.env);

export function resolveDockerSocketPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
) {
  if (env.DOCKER_HOST) return undefined;
  if (env.DOCKER_SOCKET) return env.DOCKER_SOCKET;
  if (platform === "darwin") {
    const userSocket = path.join(env.HOME ?? homedir(), ".docker", "run", "docker.sock");
    if (existsSync(userSocket)) return userSocket;
  }
  return platform === "win32" ? "//./pipe/docker_engine" : "/var/run/docker.sock";
}

export async function inspectSupervisorContainer(
  readMountInfo = () => readFileSync("/proc/self/mountinfo", "utf8"),
) {
  if (supervisorInfo || !process.env.HOSTNAME) return supervisorInfo;
  const inspect = async (id: string) => {
    try {
      return await docker.getContainer(id).inspect();
    } catch {
      return undefined;
    }
  };
  supervisorInfo = await inspect(process.env.HOSTNAME);
  // A container recreated from a copied config keeps the old container's
  // hostname, so HOSTNAME can name a container that no longer exists (#8565).
  // The runtime bind-mounts /etc/hostname from the container's own directory.
  const ownId = supervisorInfo ? undefined : ownContainerId(readMountInfo);
  if (ownId) supervisorInfo = await inspect(ownId);
  return supervisorInfo;
}

function ownContainerId(readMountInfo: () => string) {
  let mountInfo: string;
  try {
    mountInfo = readMountInfo();
  } catch {
    return undefined;
  }
  for (const line of mountInfo.split("\n")) {
    const [, , , root, mountPoint] = line.split(" ");
    if (mountPoint !== "/etc/hostname") continue;
    const id = root?.match(/\/([0-9a-f]{64})\/(?:userdata\/)?hostname$/)?.[1];
    if (id) return id;
  }
  return undefined;
}
