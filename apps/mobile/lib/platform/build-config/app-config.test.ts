// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { ConfigContext, ExpoConfig } from "expo/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import appConfig from "../../../app.config";

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  readFileSync: vi.fn((file: string) =>
    String(file).endsWith("LICENSE") ? "license text" : "notice text",
  ),
}));

beforeEach(() => {
  vi.stubEnv("EAS_BUILD_PROFILE", "production");
  vi.stubEnv("CONFIGURATION", undefined);
  vi.stubEnv("PLATFORM_NAME", undefined);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
  vi.stubEnv("KRYPTON_IOS_BUNDLE_ID", undefined);
  vi.stubEnv("KRYPTON_APPLE_TEAM_ID", undefined);
  vi.stubEnv("KRYPTON_EXPO_PROJECT_ID", undefined);
  vi.stubEnv("KRYPTON_EXPO_OWNER", undefined);
  vi.stubEnv("EAS_PROJECT_ID", undefined);
  vi.stubEnv("EXPO_OWNER", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const config: ExpoConfig = {
  name: "Example",
  slug: "example",
  android: { package: "com.example.app", permissions: ["POST_NOTIFICATIONS"] },
  ios: { bundleIdentifier: "com.example.app" },
  extra: { example: true },
};

const legalNotices = { license: "license text", notice: "notice text" };

function context(config: ExpoConfig): ConfigContext {
  return { config, projectRoot: "/project", staticConfigPath: null, packageJsonPath: null };
}

const appReturn = (host: string) => ({
  action: "VIEW",
  autoVerify: true,
  data: [{ scheme: "https", host, path: "/api/v1/krypton/app-return/integrations" }],
  category: ["BROWSABLE", "DEFAULT"],
});

const passkeys = {
  ios: {
    ...config.ios,
    associatedDomains: ["webcredentials:app.example.com", "applinks:app.example.com"],
  },
  android: { ...config.android, intentFilters: [appReturn("app.example.com")] },
  extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
};

describe("mobile app config", () => {
  it("loads the Firebase file path while preserving the existing config", () => {
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");

    expect(appConfig(context(config))).toEqual({
      ...config,
      ...passkeys,
      android: { ...passkeys.android, googleServicesFile: "/build/google-services.json" },
      extra: { ...passkeys.extra, legalNotices },
    });
    expect(config.android).not.toHaveProperty("googleServicesFile");
  });

  it("leaves the config unchanged when no variable applies", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
    const existing = {
      ...config,
      android: { ...config.android, googleServicesFile: "./custom-google-services.json" },
    };

    expect(appConfig(context(existing))).toEqual({
      ...existing,
      extra: { ...existing.extra, legalNotices },
    });
    expect(appConfig(context(config)).android).toBe(config.android);
  });

  it("adds Android config when none exists", () => {
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");
    const { android: _android, ...withoutAndroid } = config;

    expect(appConfig(context(withoutAndroid))).toEqual({
      ...withoutAndroid,
      ...passkeys,
      android: {
        intentFilters: [appReturn("app.example.com")],
        googleServicesFile: "/build/google-services.json",
      },
      extra: { ...passkeys.extra, legalNotices },
    });
  });

  it("links the EAS project and owner from the release environment", () => {
    vi.stubEnv("EAS_PROJECT_ID", " 00000000-0000-4000-8000-000000000000 ");
    vi.stubEnv("EXPO_OWNER", "krypton-bot");
    const bundle = config.ios?.bundleIdentifier;

    expect(appConfig(context(config))).toEqual({
      ...config,
      ...passkeys,
      owner: "krypton-bot",
      extra: {
        ...passkeys.extra,
        eas: {
          projectId: "00000000-0000-4000-8000-000000000000",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "KryptonWidgets",
                    bundleIdentifier: `${bundle}.widgets`,
                    entitlements: { "com.apple.security.application-groups": [`group.${bundle}`] },
                  },
                  {
                    targetName: "KryptonWatch",
                    bundleIdentifier: `${bundle}.watchkitapp`,
                    entitlements: { "com.apple.security.application-groups": [`group.${bundle}`] },
                  },
                  {
                    targetName: "KryptonWatchComplications",
                    bundleIdentifier: `${bundle}.watchkitapp.complications`,
                    entitlements: { "com.apple.security.application-groups": [`group.${bundle}`] },
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: `${bundle}.expo-sharing-extension`,
                    entitlements: {
                      "com.apple.security.application-groups": ["group.bot.krypton.app"],
                    },
                  },
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: `${bundle}.notifications`,
                    entitlements: {
                      "com.apple.developer.usernotifications.communication": true,
                    },
                  },
                ],
              },
            },
          },
        },
        legalNotices,
      },
      updates: {
        enabled: true,
        url: "https://u.expo.dev/00000000-0000-4000-8000-000000000000",
        checkAutomatically: "ON_LOAD",
        fallbackToCacheTimeout: 0,
      },
    });
  });

  it("keeps over-the-air updates off without an EAS project", () => {
    const updates = { enabled: false };

    expect(appConfig(context({ ...config, updates })).updates).toBe(updates);
  });

  it("associates the default server's domain for passkeys and keeps other domains", () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://App.Example.com:8443/api");
    const existing = { ...config, ios: { ...config.ios, associatedDomains: ["applinks:x.test"] } };

    expect(appConfig(context(existing))).toEqual({
      ...config,
      ios: {
        ...config.ios,
        associatedDomains: [
          "applinks:x.test",
          "webcredentials:app.example.com",
          "applinks:app.example.com",
        ],
      },
      android: { ...config.android, intentFilters: [appReturn("app.example.com")] },
      extra: { ...config.extra, passkeyRpIds: ["app.example.com"], legalNotices },
    });
  });

  it("asks a development build to fetch the association itself in developer mode", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("KRYPTON_PASSKEY_DEVELOPER_MODE", "1");

    expect(appConfig(context(config))).toEqual({
      ...config,
      ios: {
        ...config.ios,
        associatedDomains: [
          "webcredentials:app.example.com?mode=developer",
          "applinks:app.example.com?mode=developer",
        ],
      },
      android: { ...config.android, intentFilters: [appReturn("app.example.com")] },
      extra: { ...config.extra, passkeyRpIds: ["app.example.com"], legalNotices },
    });
  });

  it.each([
    "http://app.example.com",
    "https://localhost:3100",
    "https://192.168.1.20",
    "https://[::1]",
    "not a url",
  ])("skips passkey domains for %s", (url) => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", url);
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);

    expect(appConfig(context(config))).toEqual({
      ...config,
      extra: { ...config.extra, legalNotices },
    });
  });

  it("moves iOS bundle ID, team ID, share app group, and EAS extensions, and detaches upstream Expo defaults when no project ID is given", () => {
    vi.stubEnv("KRYPTON_IOS_BUNDLE_ID", "com.example.krypton");
    vi.stubEnv("KRYPTON_APPLE_TEAM_ID", "TEAM123456");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      ios: { bundleIdentifier: "com.krypton.app", supportsTablet: true },
      plugins: [
        "expo-router",
        [
          "expo-sharing",
          {
            ios: { enabled: true, appGroupId: "group.com.krypton.app" },
            android: { enabled: true },
          },
        ],
      ],
      extra: {
        ...config.extra,
        eas: {
          projectId: "upstream-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "KryptonWidgets",
                    bundleIdentifier: "com.krypton.app.widgets",
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: "com.krypton.app.expo-sharing-extension",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.com.krypton.app"],
                    },
                  },
                  {
                    targetName: "OtherExt",
                    bundleIdentifier: "org.other.ext",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.org.other"],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/upstream-project", fallbackToCacheTimeout: 0 },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: { ...upstream.android, intentFilters: [appReturn("app.example.com")] },
      ios: {
        bundleIdentifier: "com.example.krypton",
        supportsTablet: true,
        appleTeamId: "TEAM123456",
        associatedDomains: ["webcredentials:app.example.com", "applinks:app.example.com"],
      },
      plugins: [
        "expo-router",
        [
          "expo-sharing",
          {
            ios: { enabled: true, appGroupId: "group.com.example.krypton" },
            android: { enabled: true },
          },
        ],
      ],
      extra: {
        ...passkeys.extra,
        legalNotices,
        iosAppGroup: "group.com.example.krypton",
        eas: {
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "KryptonWidgets",
                    bundleIdentifier: "com.example.krypton.widgets",
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: "com.example.krypton.expo-sharing-extension",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.com.example.krypton"],
                    },
                  },
                  {
                    targetName: "OtherExt",
                    bundleIdentifier: "org.other.ext",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.org.other"],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      updates: { enabled: false, fallbackToCacheTimeout: 0 },
    });
    expect(actual).not.toHaveProperty("owner");
    expect(upstream.ios?.bundleIdentifier).toBe("com.krypton.app");
  });

  it("points push tokens and OTA updates at a self-built app's own Expo project", () => {
    vi.stubEnv("KRYPTON_EXPO_PROJECT_ID", "own-project");
    vi.stubEnv("KRYPTON_EXPO_OWNER", "own-owner");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      extra: { ...config.extra, eas: { projectId: "upstream-project", build: { keep: true } } },
      updates: { url: "https://u.expo.dev/upstream-project", fallbackToCacheTimeout: 0 },
    };

    expect(appConfig(context(upstream))).toEqual({
      ...upstream,
      ...passkeys,
      owner: "own-owner",
      extra: {
        ...passkeys.extra,
        legalNotices,
        eas: { projectId: "own-project", build: { keep: true } },
      },
      updates: { url: "https://u.expo.dev/own-project", fallbackToCacheTimeout: 0 },
    });
  });

  it("carries no upstream update-signing certificate into over-the-air updates", () => {
    const linked: ExpoConfig = {
      ...config,
      extra: { ...config.extra, eas: { projectId: "linked-project" } },
      updates: { url: "https://u.expo.dev/linked-project" },
    };

    expect(appConfig(context(linked)).updates).toEqual({
      url: "https://u.expo.dev/linked-project",
    });
  });

  it("drops upstream owner when KRYPTON_EXPO_PROJECT_ID is set without KRYPTON_EXPO_OWNER", () => {
    vi.stubEnv("KRYPTON_EXPO_PROJECT_ID", "own-project");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      extra: { ...config.extra, eas: { projectId: "upstream-project" } },
      updates: { url: "https://u.expo.dev/upstream-project" },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      ...passkeys,
      extra: {
        ...passkeys.extra,
        legalNotices,
        eas: { projectId: "own-project" },
      },
      updates: { url: "https://u.expo.dev/own-project" },
    });
    expect(actual).not.toHaveProperty("owner");
  });

  it("combines self-signed iOS bundle and Expo project overrides without clobbering EAS config", () => {
    vi.stubEnv("KRYPTON_IOS_BUNDLE_ID", "com.example.krypton");
    vi.stubEnv("KRYPTON_EXPO_PROJECT_ID", "own-project");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      ios: { bundleIdentifier: "com.krypton.app" },
      extra: {
        ...config.extra,
        eas: {
          projectId: "upstream-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: "com.krypton.app.notifications",
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/upstream-project" },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: { ...upstream.android, intentFilters: [appReturn("app.example.com")] },
      ios: {
        bundleIdentifier: "com.example.krypton",
        associatedDomains: ["webcredentials:app.example.com", "applinks:app.example.com"],
      },
      extra: {
        ...passkeys.extra,
        legalNotices,
        iosAppGroup: "group.com.example.krypton",
        eas: {
          projectId: "own-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: "com.example.krypton.notifications",
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/own-project" },
    });
    expect(actual).not.toHaveProperty("owner");
  });

  it("rejects malformed bundle IDs, team IDs, and Expo project IDs", () => {
    vi.stubEnv("KRYPTON_IOS_BUNDLE_ID", "not a bundle id");
    expect(() => appConfig(context(config))).toThrow(
      "KRYPTON_IOS_BUNDLE_ID must be a reverse-DNS bundle identifier.",
    );

    vi.stubEnv("KRYPTON_IOS_BUNDLE_ID", undefined);
    vi.stubEnv("KRYPTON_APPLE_TEAM_ID", "Team (ABC123)");
    expect(() => appConfig(context(config))).toThrow(
      "KRYPTON_APPLE_TEAM_ID must be a 10-character Apple Developer Team ID.",
    );

    vi.stubEnv("KRYPTON_APPLE_TEAM_ID", undefined);
    vi.stubEnv("KRYPTON_EXPO_PROJECT_ID", "https://u.expo.dev/abc");
    expect(() => appConfig(context(config))).toThrow(
      "KRYPTON_EXPO_PROJECT_ID must be an Expo project ID.",
    );
  });

  describe("physical-device API URL guard", () => {
    it.each([
      {
        label: "EAS production environment",
        env: { EAS_BUILD_PROFILE: "production" },
      },
      {
        label: "EAS preview environment",
        env: { EAS_BUILD_PROFILE: "preview" },
      },
      {
        label: "EAS android-apk environment",
        env: { EAS_BUILD_PROFILE: "android-apk" },
      },
      {
        label: "EAS diagnostic environment",
        env: { EAS_BUILD_PROFILE: "diagnostic" },
      },
      {
        label: "Xcode iOS device Release build",
        env: { EAS_BUILD_PROFILE: undefined, CONFIGURATION: "Release", PLATFORM_NAME: "iphoneos" },
      },
    ])("requires a reachable https:// API URL for $label", ({ label, env }) => {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);

      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      expect(() => appConfig(context(config))).toThrow(label);

      vi.stubEnv("EXPO_PUBLIC_API_URL", "http://127.0.0.1:3100");
      expect(() => appConfig(context(config))).toThrow("must use HTTPS");

      vi.stubEnv("EXPO_PUBLIC_API_URL", "https:app.example.com");
      expect(() => appConfig(context(config))).toThrow("must be a valid https:// URL.");

      vi.stubEnv("EXPO_PUBLIC_API_URL", "https://localhost:3100");
      expect(() => appConfig(context(config))).toThrow("localhost or a loopback address");

      vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
      expect(() => appConfig(context(config))).not.toThrow();
    });

    it.each([
      "https://localhost",
      "https://localhost:3100",
      "https://localhost.",
      "https://api.localhost:3100",
      "https://127.0.0.1:3100",
      "https://127.0.0.2",
      "https://[::1]:3100",
      "https://[::ffff:127.0.0.1]",
      "https://0.0.0.0:3100",
      "https://[::]:3100",
      "https://[::ffff:0.0.0.0]",
    ])("rejects loopback API URL %s for device builds", (url) => {
      vi.stubEnv("EXPO_PUBLIC_API_URL", url);
      expect(() => appConfig(context(config))).toThrow("localhost or a loopback address");
    });

    it.each([
      "https:app.example.com",
      "https:/app.example.com",
      "https:///app.example.com",
      "https:\\\\app.example.com",
      " https://app.example.com ",
    ])("rejects non-explicit HTTPS URL spelling %s", (url) => {
      vi.stubEnv("EXPO_PUBLIC_API_URL", url);
      expect(() => appConfig(context(config))).toThrow("must be a valid https:// URL.");
    });

    it("allows Release iOS Simulator and Debug builds without a remote HTTPS API URL", () => {
      vi.stubEnv("EAS_BUILD_PROFILE", undefined);
      vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
      // Krypton adds the legal notices to extra; nothing else changes.
      const withNotices = { ...config, extra: { ...config.extra, legalNotices } };

      // Unsigned iOS Simulator CI builds Release with no API URL.
      vi.stubEnv("CONFIGURATION", "Release");
      vi.stubEnv("PLATFORM_NAME", "iphonesimulator");
      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      expect(appConfig(context(config))).toEqual(withNotices);

      // Local Release simulator benchmarks target a loopback HTTP API.
      vi.stubEnv("EXPO_PUBLIC_API_URL", "http://127.0.0.1:3120");
      expect(appConfig(context(config))).toEqual(withNotices);

      // Debug builds on physical devices remain open for local development.
      vi.stubEnv("CONFIGURATION", "Debug");
      vi.stubEnv("PLATFORM_NAME", "iphoneos");
      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      expect(appConfig(context(config))).toEqual(withNotices);
    });

    it("strips iOS extensions for local dev when KRYPTON_IOS_MINIMAL=1 and rejects it on release builds", () => {
      vi.stubEnv("KRYPTON_IOS_MINIMAL", "1");
      vi.stubEnv("EAS_BUILD_PROFILE", undefined);
      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      const full: ExpoConfig = {
        ...config,
        plugins: [
          "expo-router",
          "./plugins/with-share-extension",
          ["expo-sharing", { ios: { enabled: true }, android: { enabled: true } }],
          "./plugins/with-agent-notifications",
          "./plugins/with-app-intents",
          "./plugins/with-apple-watch",
        ],
        extra: {
          ...config.extra,
          eas: {
            projectId: "p",
            build: {
              experimental: {
                ios: {
                  appExtensions: [
                    { targetName: "KryptonWatch", bundleIdentifier: "com.krypton.app.watchkitapp" },
                  ],
                },
              },
            },
          },
        },
      };

      const minimal = appConfig(context(full));
      expect(minimal.plugins).toEqual([
        "expo-router",
        ["expo-sharing", { ios: { enabled: false }, android: { enabled: true } }],
      ]);
      expect(minimal.extra?.eas?.build?.experimental?.ios).toEqual({});

      vi.stubEnv("EAS_BUILD_PROFILE", "production");
      vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
      expect(() => appConfig(context(full))).toThrow("KRYPTON_IOS_MINIMAL=1 cannot be used");
    });
  });
});
