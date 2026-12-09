// Krypton fork, November 2026 (owner 2026-10-30, "skills like on upstream exactly. Not only
// tools"): curated Limrun skills. Our own text. Limrun's remote MCP server lists its tools at
// connect time and its tool names are not published, so the skills name the steps, never a tool.
type CuratedSkill = { name: string; description: string; body: string };

export const SKILLS = [
  {
    name: "limrun-smoke-test-app",
    description:
      "Smoke-test a mobile app on a cloud emulator, with screenshots.",
    body: `1. Ask for the platform (Android or iOS), the build (an APK or app file URL, or an app already installed) and the flow to check (for example sign in, open a screen, send a form).
2. Start one emulator or simulator with Limrun. Say it runs on the user's own Limrun account and uses its minutes.
3. Install the build and open the app. Take a screenshot of the first screen.
4. Walk the flow step by step: tap, type, scroll, and take a screenshot after each step. Read the device logs when something fails.
5. Stop the device when done, even after a failure, so it does not keep using minutes.

Report: each step with pass or fail, the screenshots, and the log lines around any crash. Never type real passwords or card numbers; use the test account the user gives.`,
  },
  {
    name: "limrun-reproduce-bug",
    description:
      "Reproduce a mobile bug on a clean cloud device, with screenshots, logs.",
    body: `1. Get the steps, the device type and OS version, and the app build from the user.
2. Start a matching device with Limrun, install the build and open the app.
3. Follow the steps exactly, with a screenshot at each one. Read the logs right after the step that should fail.
4. If it does not reproduce, try once more with a fresh device or the other platform the user names, then stop.
5. Stop every device you started.

Write a short report: reproduced or not, the exact steps, device and OS, screenshots, and the relevant log lines. Offer to file it with the GitHub app when it is connected.`,
  },
] as const satisfies readonly CuratedSkill[];
