// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import {
  CLIENT_UPDATE_REQUIRED_STATUS,
  compareBuilds,
  SERVER_BUILD_HEADER,
} from "@krypton/contracts";
import { toast } from "@krypton/ui-web";
import { t } from "@lingui/core/macro";
import { voiceWorkInProgress } from "../calls/call-activity";
import {
  composerBlocksRequiredReload,
  composerHoldsUnsavedWork,
  hasUnsentComposerDraft,
} from "../composer/composer-draft";
import { onRpcResponse } from "../query/rpc";
import { CLIENT_BUILD } from "./client-build";
import { hasOpenDialog } from "./has-open-dialog";
import { recoveryReload } from "./preload-recovery";

const ATTEMPT_KEY = "rk:client-update-attempt";
/** No keys, pointer, or scrolling for this long counts as idle. */
export const CLIENT_UPDATE_IDLE_MS = 5 * 60_000;
/** Ask the web server at most this often whether it already serves the newer build. */
export const CLIENT_UPDATE_CHECK_SPACING_MS = 30_000;
/**
 * Tabs nobody is using reload at their own moment within this long of hearing about a build. A
 * deploy reaches every open tab at once, and each reload loads the whole app again.
 */
export const CLIENT_UPDATE_SPREAD_MS = 10 * 60_000;
/** A refused tab re-checks the served build each minute for this many minutes (a rollout). */
export const CLIENT_UPDATE_REQUIRED_RETRIES = 10;
/** A visible tab asks `/build-id` this often, so a deploy is offered even with no API traffic. */
export const CLIENT_UPDATE_POLL_MS = 5 * 60_000;
const INPUT_EVENTS = ["keydown", "pointerdown", "input", "wheel", "touchstart"] as const;
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** `required`: the server refused this build. */
type Moment = "hidden" | "navigation" | "idle" | "required";

export type ClientUpdateDeps = {
  build: string;
  document: Pick<Document, "visibilityState" | "activeElement" | "querySelector">;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  listen: (type: string, listener: () => void) => () => void;
  /** Every API reply. */
  responses: (listener: (response: Response) => void) => () => void;
  /** The build the web server serves right now, from `/build-id`. */
  servedBuild: () => Promise<string | null>;
  /** The shared recovery reload; false when its loop guard refused. */
  reload: () => boolean;
  /** A reload the user asked for, which no cooldown may refuse. */
  userReload: () => void;
  /** Work a reload would lose at any moment: a call, a send in flight, attachments in memory. */
  holdsUnsavedWork: () => boolean;
  /** Protect calls, pending sends and unsaved drafts. A refused build cannot send attachments. */
  blocksRequiredReload: () => boolean;
  /** A refused build is waiting on work: let the user reload now instead. */
  offerReload: () => void;
  /** Also saved-but-unsent text, which blocks only the idle reload. */
  hasUnsentDraft: () => boolean;
  now: () => number;
  random: () => number;
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

/**
 * Moves an open tab onto a newer deployment without interrupting anyone. API replies name the
 * deployed build; once it is newer than this bundle, the tab reloads as the person leaves it or
 * navigates, or at a random moment while it is hidden or idle with nothing unsent. It reloads only
 * after the web server confirms it already serves a newer build, which it may not yet mid-deploy. A refused client (426) reloads as
 * soon as no typed text, open dialog, or unsaved work would be lost, offering a reload meanwhile.
 *
 * Loops are impossible by construction: every reload records the build it left and the build it
 * expected, and a tab that comes back on the same build never reloads for that target again (a
 * desktop app's bundled renderer, or a cache that served the old page). The shared recovery guard
 * also allows at most one automatic reload per cooldown.
 *
 * Once the server confirms a newer build, `ready()` names it so the app can offer a reload at
 * once instead of waiting for a safe moment. A visible tab also asks the server on focus and every
 * few minutes, so a deploy is noticed without API traffic; hidden tabs never poll.
 */
export function createClientUpdates(deps: ClientUpdateDeps) {
  let target: string | null = null;
  let unattendedFrom = 0;
  let lastInput = deps.now();
  let lastCheck = Number.NEGATIVE_INFINITY;
  let checking = false;
  let requiredRetries = 0;
  let ready: string | null = null;
  let lastProbe = Number.NEGATIVE_INFINITY;
  /** A safe moment that arrived while a check was in flight; the check uses it. */
  let queued: Moment | null = null;
  const subscribers = new Set<() => void>();

  const attempted = (build: string): boolean => {
    try {
      const saved: unknown = JSON.parse(deps.storage?.getItem(ATTEMPT_KEY) ?? "null");
      if (!saved || typeof saved !== "object") return false;
      const { from, to } = saved as { from?: unknown; to?: unknown };
      return from === deps.build && (compareBuilds(to, build) ?? -1) >= 0;
    } catch {
      return false;
    }
  };
  const newer = (build: string | null | undefined): build is string =>
    (compareBuilds(deps.build, build) ?? 0) < 0;

  const editing = (): boolean => {
    const element = deps.document.activeElement as
      | (Element & { value?: unknown; type?: unknown; isContentEditable?: boolean })
      | null;
    if (!element) return false;
    if (typeof element.value === "string") {
      const tag = element.tagName?.toUpperCase();
      if (tag && tag !== "TEXTAREA") {
        if (tag !== "INPUT") return false;
        const type = typeof element.type === "string" ? element.type.toLowerCase() : "text";
        if (NON_TEXT_INPUT_TYPES.has(type)) return false;
      }
      return element.value !== "";
    }
    return Boolean(element.isContentEditable && element.textContent);
  };
  const safe = (moment: Moment): boolean => {
    if (moment === "hidden" && deps.document.visibilityState !== "hidden") return false;
    const held = moment === "required" ? deps.blocksRequiredReload() : deps.holdsUnsavedWork();
    if (editing() || held) return false;
    if (hasOpenDialog(deps.document)) {
      return false;
    }
    if (moment !== "idle") return true;
    return deps.now() - lastInput >= CLIENT_UPDATE_IDLE_MS && !deps.hasUnsentDraft();
  };

  const remember = (value: string | null) => {
    try {
      if (value === null) deps.storage?.removeItem(ATTEMPT_KEY);
      else deps.storage?.setItem(ATTEMPT_KEY, value);
    } catch {
      // Without session storage the recovery guard still bounds reloads to one per cooldown.
    }
  };

  /**
   * Reload only onto a build the server already serves, and only once per build pair. Re-checks
   * that the moment is still safe after the fetch.
   */
  const reloadOntoServedBuild = async (moment: Moment): Promise<boolean> => {
    checking = true;
    lastCheck = deps.now();
    try {
      const served = await deps.servedBuild().catch(() => null);
      if (!newer(served) || attempted(served)) return false;
      offer(served);
      if (moment && queued && safe(queued)) moment = queued;
      // Offered, but an idle tab still reloads only at its own moment after a deploy.
      if (moment === "idle" && deps.now() < unattendedFrom) return false;
      if (moment && !safe(moment)) {
        // Work appeared while it checked: a held refusal keeps the retry this check used.
        if (moment === "required") {
          requiredRetries = Math.min(requiredRetries + 1, CLIENT_UPDATE_REQUIRED_RETRIES);
        }
        return false;
      }
      let previous: string | null = null;
      try {
        previous = deps.storage?.getItem(ATTEMPT_KEY) ?? null;
      } catch {
        // Nothing to restore.
      }
      remember(JSON.stringify({ from: deps.build, to: served }));
      if (deps.reload()) return true;
      // The recovery guard refused (offline, or cooling down): this pair was never tried.
      remember(previous);
      return false;
    } finally {
      checking = false;
      queued = null;
    }
  };

  const offer = (build: string) => {
    if (ready && (compareBuilds(ready, build) ?? 0) >= 0) return;
    ready = build;
    if (!target || (compareBuilds(target, build) ?? 0) < 0) {
      target = build;
      unattendedFrom = deps.now() + deps.random() * CLIENT_UPDATE_SPREAD_MS;
    }
    for (const subscriber of subscribers) subscriber();
  };

  /**
   * Ask the web server for its build (spaced, visible tabs only) and offer it; the reload itself
   * still waits for the idle rule, or a safe moment that arrives meanwhile. A user coming back to
   * the window is not idle.
   */
  const check = (returning = false) => {
    if (returning) lastInput = deps.now();
    if (checking || deps.document.visibilityState === "hidden") return;
    if (deps.now() - lastCheck < CLIENT_UPDATE_CHECK_SPACING_MS) return;
    lastProbe = deps.now();
    void reloadOntoServedBuild("idle");
  };

  const tryAt = (moment: Moment) => {
    if (!target || !safe(moment)) return;
    if (checking) {
      queued = moment;
      return;
    }
    // Spacing waits out a rollout; a build the server already confirmed needs no wait.
    if (ready !== target && deps.now() - lastCheck < CLIENT_UPDATE_CHECK_SPACING_MS) return;
    void reloadOntoServedBuild(moment);
  };
  /** False when a check is running or the moment is not safe, so a held refusal keeps its retries. */
  const tryRequired = (): boolean => {
    if (checking) return false;
    if (!safe("required")) {
      deps.offerReload();
      return false;
    }
    void reloadOntoServedBuild("required");
    return true;
  };

  const updates = {
    /** Every API reply names the deployed build. */
    noteServerBuild(build: string | null | undefined) {
      if (!newer(build) || attempted(build)) return;
      if (target && (compareBuilds(target, build) ?? 0) >= 0) return;
      target = build;
      unattendedFrom = deps.now() + deps.random() * CLIENT_UPDATE_SPREAD_MS;
      check(); // Krypton fork hook: a visible tab offers the build at once; hidden ones wait.
    },
    /** The newer build the server already serves, once known; null otherwise. */
    ready: (): string | null => ready,
    subscribe(listener: () => void): () => void {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    /** True when reloading now would lose work a draft cannot keep (attachments, a send, a call). */
    reloadWouldLoseWork: (): boolean => deps.holdsUnsavedWork(),
    /** The user asked to reload onto the ready build. Typed drafts are saved and survive it. */
    reloadNow() {
      if (ready) remember(JSON.stringify({ from: deps.build, to: ready }));
      deps.userReload();
    },
    /**
     * The server refused this build: reload now unless that would lose work, else once it is gone.
     * Mid-rollout the web server may still serve this build, so keep checking each minute for a while.
     */
    updateRequired() {
      if (!deps.build) return;
      requiredRetries = CLIENT_UPDATE_REQUIRED_RETRIES;
      tryRequired();
    },
    navigated() {
      tryAt("navigation");
    },
    install(): () => void {
      if (!deps.build) return () => {};
      const noteInput = () => {
        lastInput = deps.now();
      };
      const stops = [
        deps.responses((response) => {
          if (response.status === CLIENT_UPDATE_REQUIRED_STATUS) updates.updateRequired();
          else updates.noteServerBuild(response.headers.get(SERVER_BUILD_HEADER));
        }),
        ...INPUT_EVENTS.map((type) => deps.listen(type, noteInput)),
        deps.listen("visibilitychange", () => {
          if (deps.document.visibilityState === "hidden") tryAt("hidden");
          else check(true);
        }),
        deps.listen("focus", () => check(true)),
      ];
      const idle = deps.setInterval(() => {
        if (requiredRetries > 0) {
          if (tryRequired()) requiredRetries--;
        } else if (
          !ready &&
          deps.document.visibilityState !== "hidden" &&
          deps.now() - lastProbe >= CLIENT_UPDATE_POLL_MS
        ) {
          check();
        } else if (deps.now() >= unattendedFrom)
          // A hidden tab mid-rollout keeps retrying the build it was told of.
          tryAt(deps.document.visibilityState === "hidden" ? "hidden" : "idle");
      }, 60_000);
      return () => {
        for (const stop of stops) stop();
        deps.clearInterval(idle);
      };
    },
  };
  return updates;
}

let shared: ReturnType<typeof createClientUpdates> | undefined;

function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** The tab's one update tracker. */
export function clientUpdates(): ReturnType<typeof createClientUpdates> {
  shared ??= createClientUpdates({
    build: typeof window === "undefined" ? "" : CLIENT_BUILD,
    document: globalThis.document,
    storage: typeof window === "undefined" ? null : sessionStorageOrNull(),
    listen: (type, listener) => {
      const target = type === "visibilitychange" ? document : window;
      // Window focus only: a capturing listener would also see every field gaining focus.
      const capture = type !== "focus";
      target.addEventListener(type, listener, { capture, passive: true });
      return () => target.removeEventListener(type, listener, { capture });
    },
    responses: onRpcResponse,
    servedBuild: async () => {
      const response = await fetch("/build-id", { cache: "no-store", credentials: "omit" });
      return response.ok ? (await response.text()).trim() : null;
    },
    reload: recoveryReload,
    userReload: () => window.location.reload(),
    holdsUnsavedWork: () => voiceWorkInProgress() || composerHoldsUnsavedWork(),
    blocksRequiredReload: () => voiceWorkInProgress() || composerBlocksRequiredReload(),
    offerReload: () =>
      toast(t`Update required`, {
        id: "client-update-required",
        duration: Number.POSITIVE_INFINITY,
        dismissible: false,
        action: { label: t`Reload`, onClick: () => window.location.reload() },
      }),
    hasUnsentDraft: () => hasUnsentComposerDraft(),
    now: () => Date.now(),
    random: Math.random,
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (handle) => window.clearInterval(handle as number),
  });
  return shared;
}
