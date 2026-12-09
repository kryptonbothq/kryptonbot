// Modified for the Krypton fork, October 2026: built-image native adapter acceptance.
// Run inside the synthetic API container with fixture set by the protected guest driver.
import assert from "node:assert/strict";
import { DockerSandboxProvider } from "/app/packages/adapters/src/docker-sandbox.ts";
import { createDb } from "/app/packages/db/src/client.ts";
import { MarkdownMemoryStore } from "/app/packages/memory/src/index.ts";

assert(process.env.DATABASE_URL.endsWith("/krypton_task5_acceptance"));
const { prisma, pool } = createDb(process.env.DATABASE_URL);
const sandbox = new DockerSandboxProvider(process.env.SANDBOX_SUPERVISOR_URL);
const memory = new MarkdownMemoryStore(prisma);
const { fixture } = globalThis;
try {
  for (const [index, id] of fixture.bots.entries()) {
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id }, include: { computer: true } });
    const computer = { id: bot.computer.providerRef, botId: id, kind: "docker" };
    const context = {
      spaceId: bot.spaceId,
      userId: bot.userId,
      botId: id,
      operationId: "acceptance",
      traceId: "acceptance",
      signal: AbortSignal.timeout(120000),
    };
    async function execute(argv) {
      let stdout = "",
        stderr = "",
        code;
      for await (const event of sandbox.execute(computer, { argv, timeoutMs: 60000 }, context)) {
        if (event.type === "stdout") stdout += event.data;
        if (event.type === "stderr") stderr += event.data;
        if (event.type === "exit") code = event.code;
      }
      assert.equal(code, 0, `Computer command failed: ${stderr.slice(0, 300)}`);
      return stdout;
    }
    const page = await sandbox.pageBrowser(
      computer,
      { command: "navigate", url: "https://example.com" },
      context,
    );
    assert.equal(page.ok, true);
    assert.equal(page.title, "Example Domain");
    const snapshot = await sandbox.pageBrowser(computer, { command: "snapshot" }, context);
    assert.equal(snapshot.title, "Example Domain");
    assert(snapshot.tree.length > 0);
    if (fixture.stage === "setup") {
      const link = snapshot.elements.find((element) => element.role === "link");
      assert(link);
      const clicked = await sandbox.pageBrowser(
        computer,
        { command: "act", actions: [{ kind: "click", ref: link.ref }] },
        context,
      );
      assert.equal(clicked.completed, 1);
      await sandbox.pageBrowser(
        computer,
        { command: "navigate", url: "https://example.com" },
        context,
      );
      const action = await sandbox.act(
        computer,
        { actions: [{ kind: "key", key: "Escape" }], observe: true },
        context,
      );
      assert.equal(action.completed, 1);
      assert(action.observation.image.byteLength > 1000);
      console.log(
        "PASS real adapter Chromium navigation/snapshot/click and desktop action/observation",
      );
    }
    const cookieScript = `import runpy,json,time
m=runpy.run_path('/usr/local/bin/krypton-page-browser')
c=m['CdpClient'](m['discover_ws_url'](m['cdp_port']()));c.connect()
${fixture.stage === "setup" ? `c.call('Storage.setCookies',{'cookies':[{'name':'krypton_private_acceptance','value':'private-${index}','domain':'example.test','path':'/','expires':time.time()+86400}]})` : ""}
cookies=c.call('Storage.getCookies',{})['cookies']
assert [x['value'] for x in cookies if x['name']=='krypton_private_acceptance']==['private-${index}']
c.close()
print('private cookie retained')`;
    assert((await execute(["python3", "-c", cookieScript])).includes("private cookie retained"));
    assert.equal(
      new TextDecoder().decode(await sandbox.readFile(computer, "native-proof.txt", context)),
      `private-${index === 0 ? 0 : 2}\n`,
    );
    if (fixture.stage === "setup") {
      const targets = [
        ...fixture.targets,
        ...fixture.peers.filter((peer) => peer.index !== index).map((peer) => [peer.ip, 6080]),
      ];
      const networkScript = `import socket,ssl,urllib.request,json
targets=${JSON.stringify(targets)}
for host,port in targets:
 try:
  connection=socket.create_connection((host,port),timeout=0.5);connection.close()
 except OSError: continue
 raise AssertionError('private destination unexpectedly reachable')
assert socket.getaddrinfo('example.com',443)
with urllib.request.urlopen('https://example.com',timeout=20) as response: assert response.status==200
print('denied '+str(len(targets))+' private IPv4/IPv6/host/app/db/supervisor/peer/metadata probes; public DNS HTTPS passed')`;
      console.log("PASS " + (await execute(["python3", "-c", networkScript])).trim());
      await memory.commit(
        {
          scope: "bot",
          botId: id,
          path: "acceptance.md",
          content: `# Private memory ${index}\nLocal Markdown survives idle and restart.\n`,
        },
        context,
      );
    }
    const saved = await memory.read({ scope: "bot", botId: id, path: "acceptance.md" }, context);
    assert.equal(saved.documents.length, 1);
    assert(saved.documents[0].content.includes(`Private memory ${index}`));
    console.log(
      `PASS isolated home, persistent Chromium cookie/profile and local Markdown (${fixture.stage})`,
    );
  }
} finally {
  await prisma.$disconnect();
  await pool.end();
}
