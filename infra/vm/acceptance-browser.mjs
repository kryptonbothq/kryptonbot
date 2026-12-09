// Modified for the Krypton fork, October 2026: native private-browser acceptance.
import { readFile } from "node:fs/promises";
import { chromium, expect } from "/work/apps/web/node_modules/@playwright/test/index.mjs";

const fixture = JSON.parse(await readFile("/qa/fixture.json", "utf8"));
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: [
    "--disable-dev-shm-usage",
    `--ignore-certificate-errors-spki-list=${process.env.QA_CERT_SPKI}`,
  ],
});
const context = await browser.newContext({
  baseURL: "https://localhost:8180",
  viewport: { width: 1440, height: 1000 },
});
const page = await context.newPage();
const errors = [];
const sockets = [];
page.on("websocket", (socket) => {
  const state = { closed: false };
  sockets.push(state);
  socket.on("close", () => {
    state.closed = true;
  });
});
page.on("pageerror", (error) => errors.push(error.message));
async function rpc(procedure, input) {
  const result = await page.evaluate(
    async ({ procedure, input }) => {
      const response = await fetch(`/rpc/${procedure}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      });
      return { status: response.status, body: await response.json() };
    },
    { procedure, input },
  );
  if (result.status !== 200) throw new Error(`${procedure} returned ${result.status}`);
  return result.body.json;
}
try {
  await page.goto("/sign-in");
  await page.getByPlaceholder("Your email address").fill(fixture.users[0].email);
  await page.getByPlaceholder("Password").fill(fixture.users[0].password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/app/);
  const botId = fixture.bots[0].id;
  await page.goto(`/app/${botId}`);
  await expect(page.getByPlaceholder("Message Private 0-0")).toBeVisible();
  console.log("PASS native dashboard login and private bot chat");
  await rpc("computer/boot", { botId });
  await rpc("computer/release", { botId });
  const viewer = await rpc("computer/screenUrl", { botId });
  const anonymous = await browser.newContext({ baseURL: "https://localhost:8180" });
  const stranger = await anonymous.newPage();
  await stranger.goto("/sign-in");
  expect(await stranger.evaluate(async (url) => (await fetch(url)).status, viewer.url)).toBe(401);
  const signIn = await stranger.evaluate(
    async (user) =>
      (
        await fetch("/api/auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: user.email, password: user.password }),
        })
      ).status,
    fixture.users[1],
  );
  expect(signIn).toBe(200);
  expect(await stranger.evaluate(async (url) => (await fetch(url)).status, viewer.url)).toBe(403);
  await anonymous.close();
  const deniedInput = await page.evaluate(
    async (id) =>
      (
        await fetch("/rpc/computer/input", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { botId: id, kind: "key", payload: { key: "Escape" } } }),
        })
      ).status,
    botId,
  );
  expect(deniedInput).toBe(403);
  console.log("PASS native unauthenticated/wrong-owner viewer HTTP and no-control input fences");
  await rpc("computer/takeover", { botId });
  await page.getByTitle("Agent computer").click();
  await page.getByTestId("computer-preview").hover();
  await page.getByTestId("computer-preview-open").click();
  await expect(page.getByRole("button", { name: "Close computer" })).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const files = page.getByRole("region", { name: "Files" });
  await files.locator('input[type="file"]').setInputFiles({
    name: "browser-upload.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("native-browser-transfer\n"),
  });
  await files.getByRole("button", { name: /^browser-upload\.txt/ }).click();
  await expect(files.getByText("native-browser-transfer", { exact: true })).toBeVisible();
  const downloaded = page.waitForEvent("download");
  await files.getByRole("button", { name: "Download", exact: true }).click();
  expect(await readFile(await (await downloaded).path(), "utf8")).toBe("native-browser-transfer\n");
  console.log("PASS native browser file upload and download");
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  const terminal = page.getByRole("region", { name: "Terminal" });
  await terminal.getByRole("tab", { name: "Shell" }).click();
  const shell = page.getByTestId("computer-shell");
  await expect(shell).toContainText("$");
  await shell.click({ position: { x: 24, y: 24 } });
  await page.keyboard.type("printf 'native-pty-%s\\n' $((40+2))");
  await page.keyboard.press("Enter");
  await expect(shell).toContainText("native-pty-42");
  await page.keyboard.type(
    "test $(id -u) -eq 1000 && node --version && npm --version && gcc --version | head -1",
  );
  await page.keyboard.press("Enter");
  await expect(shell).toContainText("v22.");
  await expect(shell).toContainText("gcc");
  await page.screenshot({ path: "/qa/native-computer.png", animations: "disabled" });
  console.log("PASS actual native terminal WebSocket, shell, nonroot Node/npm/compiler");
  const oldControl = await rpc("computer/screenUrl", { botId });
  const activeSockets = sockets.filter((socket) => !socket.closed);
  expect(activeSockets.length).toBeGreaterThan(0);
  await rpc("computer/release", { botId });
  await expect
    .poll(() => activeSockets.some((socket) => socket.closed), { timeout: 15000 })
    .toBe(true);
  expect(await page.evaluate(async (url) => (await fetch(url)).status, oldControl.url)).toBe(403);
  await rpc("computer/takeover", { botId });
  await rpc("computer/input", { botId, kind: "key", payload: { key: "Escape" } });
  console.log(
    "PASS takeover input, released control capability and active terminal WebSocket fencing",
  );
  await page.getByRole("button", { name: "Close computer" }).click();
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-nav-models").click();
  for (const [provider, contextSize] of [
    ["OpenAI Codex", "272,000"],
    ["OpenAI", "1,050,000"],
  ]) {
    await page.getByPlaceholder("Search providers").fill(provider);
    await page
      .getByTestId("model-settings")
      .getByRole("button")
      .filter({ has: page.getByText(provider, { exact: true }) })
      .first()
      .click();
    await page.getByRole("combobox", { name: "Model", exact: true }).click();
    await page.getByRole("combobox", { name: "Search models" }).fill("GPT-6.1 Sol");
    await page.getByRole("option", { name: "GPT-6.1 Sol", exact: true }).click();
    await expect(page.getByText(`Context: ${contextSize} tokens`, { exact: true })).toBeVisible();
  }
  await page.screenshot({ path: "/qa/native-model-context.png", animations: "disabled" });
  console.log(
    "PASS native current-model settings show distinct disconnected Codex and API context",
  );
  const discovered = JSON.parse(await readFile("/qa/model-dto.json", "utf8"));
  await page.route("**/rpc/models/list", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(discovered) }),
  );
  await page.getByRole("button", { name: "Close model settings" }).click();
  await page.getByTestId("user-menu-trigger").click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-nav-models").click();
  await page.getByPlaceholder("Search providers").fill("OpenAI Codex");
  await page
    .getByTestId("model-settings")
    .getByRole("button")
    .filter({ has: page.getByText("OpenAI Codex", { exact: true }) })
    .first()
    .click();
  await page.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("combobox", { name: "Search models" }).fill("GPT-6.1 Sol");
  await page.getByRole("option", { name: "GPT-6.1 Sol", exact: true }).click();
  await expect(page.getByText("Context: 196,000 tokens", { exact: true })).toBeVisible();
  console.log(
    "PASS synthetic account-discovered production-handler DTO context rendered without provider HTTP",
  );
  expect(errors).toEqual([]);
  console.log("PASS no browser page errors");
} finally {
  await browser.close();
}
