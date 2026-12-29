import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const mobile = join(import.meta.dirname, "..");
const read = (file) => readFileSync(join(mobile, file), "utf8");
const constant = (file, name) => read(file).match(new RegExp(`${name} = "([^"]+)"`))?.[1];

describe("KryptonIntents", () => {
  // The intents read what the app saved; renaming a key on one side would break them silently.
  it("reads the secure-store keys the app writes", () => {
    const swift = read("ios-intents/KryptonIntents.swift");
    for (const [file, name] of [
      ["lib/api/session.ts", "SESSION_KEY"],
      ["lib/api/server-config.ts", "API_BASE_STORAGE_KEY"],
      ["lib/api/api.ts", "SPACE_KEY"],
      ["lib/inbox/last-bot.ts", "LAST_BOT_KEY"],
      ["lib/api/server-headers.ts", "SERVER_HEADERS_KEY"],
    ]) {
      const key = constant(file, name);
      expect(key, `${name} in ${file}`).toBeTruthy();
      expect(swift).toContain(`secureStoreItem("${key}")`);
    }
  });

  it("hands a voice chat to the module that reads it", () => {
    const swift = read("ios-intents/KryptonIntents.swift");
    const module = read("modules/krypton-voice-chat/ios/KryptonVoiceChatModule.swift");
    expect(swift).toContain('"krypton.pending_voice_chat"');
    expect(module).toContain('"krypton.pending_voice_chat"');
    for (const source of [swift, module]) {
      expect(source).toContain('Notification.Name("KryptonPendingVoiceChat")');
    }
  });

  it("falls back to the app's own default server", () => {
    const local = constant("lib/api/server-config.ts", "LOCAL_API");
    expect(read("plugins/with-app-intents.js")).toContain(`"${local}"`);
  });
});

describe("withAppIntents prebuild", () => {
  it("refreshes the sources without duplicating their build references", () => {
    const files = new Set();
    const copied = [];
    const added = [];
    const widgetSettings = { PRODUCT_NAME: '"KryptonWidgets"' };
    const config = {
      version: "2.0.0",
      ios: { bundleIdentifier: "com.example.app", buildNumber: "7" },
      modRequest: { projectRoot: "/project", platformProjectRoot: "/project/ios" },
      modResults: {
        hasFile: (file) => files.has(file),
        pbxTargetByName: (name) => (name === "KryptonWidgets" ? {} : undefined),
        pbxNativeTargetSection: () => ({
          "app-target": { name: "Krypton" },
          "app-target_comment": "Krypton",
          "widget-target": { name: '"KryptonWidgets"' },
        }),
        pbxXCBuildConfigurationSection: () => ({ widget: { buildSettings: widgetSettings } }),
      },
    };
    const plist = { modResults: { UIBackgroundModes: ["audio"] } };
    const module = { exports: {} };
    runInNewContext(read("plugins/with-app-intents.js"), {
      module,
      __dirname: join(mobile, "plugins"),
      process: { env: { EXPO_PUBLIC_API_URL: "https://api.example.test" } },
      require: (name) => {
        if (name === "node:fs")
          return {
            copyFileSync: (...args) => copied.push(args),
            cpSync: (...args) => copied.push(args.slice(0, 2)),
          };
        if (name === "node:path") return { join };
        if (name === "./pbx-group") return createRequire(import.meta.url)("./pbx-group.js");
        if (name === "expo/config-plugins")
          return {
            withInfoPlist: (value, mod) => {
              mod(plist);
              return value;
            },
            withXcodeProject: (value, mod) => mod(value),
            IOSConfig: {
              XcodeUtils: {
                getProjectName: () => "Krypton",
                addBuildSourceFileToGroup: (input) => {
                  // Like the real helper, a file already in its group is skipped.
                  const key = `${input.groupName}/${input.filepath}`;
                  if (!files.has(key)) added.push(input);
                  files.add(key);
                  files.add(input.filepath);
                },
              },
            },
          };
        throw new Error(`Unexpected module: ${name}`);
      },
    });
    module.exports(config);
    config.ios.bundleIdentifier = "com.example.rebuilt";
    module.exports(config);
    expect(plist.modResults.KryptonDefaultApiBase).toBe("https://api.example.test");
    expect(plist.modResults.UIBackgroundModes).toEqual(["audio"]);
    expect(copied).toContainEqual([
      join(mobile, "ios-intents/KryptonIntents.swift"),
      join("/project/ios/Krypton", "KryptonIntents.swift"),
    ]);
    expect(added.map((input) => input.filepath)).toEqual([
      "Krypton/KryptonIntents.swift",
      "Krypton/VoiceMessageRecorder.swift",
      "Krypton/VoiceMessageActivity.swift",
      "KryptonWidgets.swift",
      "HomeBots.swift",
      "PageWidget.swift",
      "PageWidgetStore.swift",
      "WorkLiveActivity.swift",
      "VoiceMessageActivity.swift",
      "WorkActivityAttributes.swift",
    ]);
    // An existing widget target still gets every source, in its own group and build phase.
    expect(added.slice(3).every((input) => input.targetUuid === "widget-target")).toBe(true);
    expect(added.slice(3).every((input) => input.groupName === "KryptonWidgets")).toBe(true);
    expect(widgetSettings).toMatchObject({
      CODE_SIGN_ENTITLEMENTS: "KryptonWidgets/KryptonWidgets.entitlements",
      KRYPTON_APP_ID: "com.example.rebuilt",
      PRODUCT_BUNDLE_IDENTIFIER: '"com.example.rebuilt.widgets"',
      CURRENT_PROJECT_VERSION: "7",
      MARKETING_VERSION: "2.0.0",
    });
  });
});

describe("widget extension", () => {
  // EAS signs only the extensions the config lists, under the bundle id the plugin gives them.
  // Modified for the Krypton fork: app.config.ts lists it next to the EAS project id, not app.json.
  it("lists the widget extension for EAS signing", () => {
    const config = read("app.config.ts");
    const targetName = config.match(/appExtensions:[\s\S]*?targetName: "([^"]+)"/)?.[1];
    expect(targetName).toBeTruthy();
    expect(read("plugins/with-app-intents.js")).toContain(`"${targetName}"`);
    expect(config).toContain("bundleIdentifier: `${result.ios?.bundleIdentifier}.widgets`");
    expect(config).toMatch(
      /\.widgets`,\s*entitlements: \{\s*"com\.apple\.security\.application-groups": \[\s*`group\.\$\{result\.ios\?\.bundleIdentifier\}`/,
    );
  });
});
