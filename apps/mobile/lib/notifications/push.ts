// Modified for the Krypton fork, October 2026: push registration failures are reported, not skipped.
import { newClientId } from "@krypton/core";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo-modules-core";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { currentApiBase, rpc, selectedSpaceId } from "../api/api";
import { currentSessionGeneration, loadSessionToken } from "../api/session";
import { resumeLiveNotifications } from "./live-notifications";
import { reportMobileError } from "../platform/monitoring";

async function notificationsAllowed() {
  // On iOS getPermissionsAsync holds Expo's shared native queue until the system answers,
  // which can take minutes after a restart, and SecureStore waits behind it. The request
  // does not hold the queue and only prompts while the user hasn't chosen yet.
  if (Platform.OS === "ios") return (await Notifications.requestPermissionsAsync()).granted;
  const existing = await Notifications.getPermissionsAsync();
  return existing.granted || (await Notifications.requestPermissionsAsync()).granted;
}

/**
 * Krypton fork: why this build cannot receive push, kept for the settings screen. "not-configured"
 * means the binary has no EAS project id (or, on Android, no Firebase config); "failed" means the
 * token or the server registration failed. Both are logged and reported once per launch instead of
 * being skipped silently.
 */
export type PushProblem = "not-configured" | "failed";

let problem: PushProblem | null = null;
const reported = new Set<PushProblem>();

export function pushProblem(): PushProblem | null {
  return problem;
}

function pushFailed(reason: PushProblem, error: unknown): PushProblem {
  problem = reason;
  console.warn(`[push] registration ${reason}`, error);
  if (!reported.has(reason)) {
    reported.add(reason);
    reportMobileError(error, "mobile.push", { "push.problem": reason });
  }
  return reason;
}

/** Registers this device for push; returns the problem, or null when registered or not allowed. */
export async function registerPushToken(): Promise<PushProblem | null> {
  if (!(await notificationsAllowed())) return null;
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) {
    return pushFailed(
      "not-configured",
      new Error("Push is not configured in this build: no EAS project id."),
    );
  }
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    if (!token) throw new Error("Expo returned an empty push token.");
    const generation = currentSessionGeneration();
    const apiBase = currentApiBase();
    const sessionToken = await loadSessionToken();
    // A sign-in still saving its token registers again once the session lands.
    if (!sessionToken) return null;
    if (generation !== currentSessionGeneration() || apiBase !== currentApiBase()) return null;
    // The server can push the moment this registration lands, before any Space load
    // resumes native notifications; sync the session first, so Android's signed-out
    // drop rule sees this account instead of the blank of a fresh sign-in. A rejected
    // resume means native never stored this session: registering would have Android
    // drop every push, so leave the token unregistered for the next attempt to retry.
    // A server native notifications skip (public http) keeps no native session, so it
    // gets plain pushes, which the drop rule never sees.
    let nativeSession: boolean;
    try {
      nativeSession = await resumeLiveNotifications(apiBase, sessionToken, selectedSpaceId() ?? "");
    } catch {
      return null;
    }
    if (generation !== currentSessionGeneration() || apiBase !== currentApiBase()) return null;
    await rpc("notifications/registerPush", {
      token,
      ...(Platform.OS === "android" &&
      nativeSession &&
      requireOptionalNativeModule<{ supportsSenderAvatars?: boolean }>("KryptonNotifications")
        ?.supportsSenderAvatars
        ? { presentation: "android_sender" as const }
        : {}),
    });
    // Krypton fork: a failed call-push registration is reported but never hides working push.
    await registerCallPushToken({ expoToken: token }).catch((error) =>
      reportMobileError(error, "mobile.push", { "push.kind": "call" }),
    );
  } catch (error) {
    // Android builds without a Firebase config cannot mint an Expo push token.
    return pushFailed(isMissingFirebase(error) ? "not-configured" : "failed", error);
  }
  problem = null;
  return null;
}

function isMissingFirebase(error: unknown): boolean {
  return /firebase|google-services|FCM/i.test(
    error instanceof Error ? error.message : String(error),
  );
}

let callTokens: { expoToken?: string; voipToken?: string } = {};
let tokenGeneration = -1;
let registeredKey: string | undefined;
let deviceIdPromise: Promise<string> | undefined;
async function installationId() {
  deviceIdPromise ??= (async () => {
    const stored = await SecureStore.getItemAsync("krypton.call-device");
    if (stored) return stored;
    const id = newClientId();
    await SecureStore.setItemAsync("krypton.call-device", id);
    return id;
  })();
  const pending = deviceIdPromise;
  try {
    return await pending;
  } catch (error) {
    if (deviceIdPromise === pending) deviceIdPromise = undefined;
    throw error;
  }
}
/** Builds without native call handling keep the account's ordinary push for incoming calls. */
const nativeCalls = Boolean(
  requireOptionalNativeModule<{ incomingState?: unknown }>("KryptonNotifications")?.incomingState,
);

export async function registerCallPushToken(tokens: { expoToken?: string; voipToken?: string }) {
  if (!nativeCalls) return;
  const generation = currentSessionGeneration();
  if (generation !== tokenGeneration) {
    callTokens = {};
    registeredKey = undefined;
    tokenGeneration = generation;
  }
  const registration = { ...callTokens, ...tokens };
  const key = JSON.stringify(registration);
  if (key === registeredKey) return;
  callTokens = registration;
  const deviceId = await installationId();
  if (generation !== currentSessionGeneration()) return;
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  await rpc("notifications/registerCallPush", { deviceId, platform: Platform.OS, ...registration });
  if (generation === currentSessionGeneration()) registeredKey = key;
}
