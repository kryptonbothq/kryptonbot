// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { once } from "node:events";
import { createServer } from "node:http";
import type { AgentRunRequest, AgentRuntimeEvent } from "@krypton/adapter-kit";
import { DEFAULT_MODEL_MAX_TOKENS } from "@krypton/contracts";
import { expect, it, vi } from "vitest";
import { WRAP_UP_PROMPT } from "../../runs/assembly/continuation.prompt.js";
import { estimateContextTokens } from "../context/context-selection.js";
import { PiAgentRuntime } from "./pi-runtime.js";
import { WRAP_UP_STOPPED_NOTE } from "./tools/pi-runtime-tools.js";

/** Small enough to reach within a test; the shipped helper limits are far wider. */
const RUN_LIMITS = { contextBudgetTokens: 128_000, wrapUpAfterToolCalls: 60 };

function chunk(delta: Record<string, unknown>, finishReason: string, inputTokens: number) {
  return `data: ${JSON.stringify({
    id: "fixture",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: 100,
      total_tokens: inputTokens + 100,
    },
  })}\n\ndata: [DONE]\n\n`;
}

/**
 * A model with a wide window that reads one more page each step until it is told to finish,
 * or forever. Records each request's estimated input tokens.
 */
async function pagingModel(options: { heedsWrapUp: boolean; pagesPerStep?: number }) {
  const sentTokens: number[] = [];
  const outputCaps: number[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      request.resume();
      response.writeHead(404).end();
      return;
    }
    let raw = "";
    for await (const part of request) raw += String(part);
    const body = JSON.parse(raw) as {
      messages: unknown[];
      max_tokens?: number;
      max_completion_tokens?: number;
    };
    const step = sentTokens.length;
    const inputTokens = estimateContextTokens(body.messages);
    sentTokens.push(inputTokens);
    outputCaps.push(body.max_completion_tokens ?? body.max_tokens ?? Number.POSITIVE_INFINITY);
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(
      options.heedsWrapUp && raw.includes(JSON.stringify(WRAP_UP_PROMPT).slice(1, -1))
        ? chunk(
            { role: "assistant", content: "Read pages 0 to 59; the rest are unread." },
            "stop",
            inputTokens,
          )
        : chunk(
            {
              role: "assistant",
              tool_calls: Array.from({ length: options.pagesPerStep ?? 1 }, (_, index) => ({
                index,
                id: `call-${step}-${index}`,
                type: "function",
                function: { name: "read_page", arguments: JSON.stringify({ page: step }) },
              })),
            },
            "tool_calls",
            inputTokens,
          ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture endpoint unavailable");
  return {
    sentTokens,
    outputCaps,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
}

async function runHelper(baseUrl: string, contextWindow = 1_000_000) {
  const executeTool = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
    page: args.page,
    // Each page is as large as a tool result may be when it enters the transcript.
    text: `page ${args.page} `.padEnd(11_500, "report text "),
  }));
  const request: AgentRunRequest = {
    botId: "fixture-bot",
    threadId: "fixture-thread",
    runId: "fixture-helper-run",
    prompt: "Read the whole report and summarize it.",
    instructions: "Use tools when useful.",
    history: [],
    usageOperationKind: "subagent",
    ...RUN_LIMITS,
    tools: [
      {
        name: "read_page",
        description: "Read one page of the report.",
        inputSchema: {
          type: "object",
          properties: { page: { type: "number" } },
          required: ["page"],
        },
        readOnly: true,
      },
    ],
    executeTool,
    model: {
      provider: "openai-compatible",
      id: "fixture",
      baseUrl,
      allowPrivateEndpoint: true,
      contextWindow,
    },
  };
  const events: AgentRuntimeEvent[] = [];
  for await (const event of new PiAgentRuntime().run(request, {
    signal: AbortSignal.timeout(30_000),
  })) {
    events.push(event);
  }
  return { events, executeTool };
}

it("keeps a long helper loop on a wide model under its context budget and ends it with a result", async () => {
  const model = await pagingModel({ heedsWrapUp: true });
  try {
    const { events, executeTool } = await runHelper(model.baseUrl);

    expect(executeTool).toHaveBeenCalledTimes(RUN_LIMITS.wrapUpAfterToolCalls);
    expect(model.sentTokens).toHaveLength(RUN_LIMITS.wrapUpAfterToolCalls + 1);
    expect(Math.max(...model.sentTokens)).toBeLessThanOrEqual(RUN_LIMITS.contextBudgetTokens);
    expect(events.at(-1)).toEqual({
      type: "done",
      text: "Read pages 0 to 59; the rest are unread.",
    });
  } finally {
    await model.close();
  }
});

it("ends a helper that keeps calling tools after it was told to finish", async () => {
  const model = await pagingModel({ heedsWrapUp: false });
  try {
    const { events, executeTool } = await runHelper(model.baseUrl);

    expect(executeTool).toHaveBeenCalledTimes(RUN_LIMITS.wrapUpAfterToolCalls);
    expect(model.sentTokens).toHaveLength(RUN_LIMITS.wrapUpAfterToolCalls + 1);
    expect(events.at(-1)).toEqual({ type: "done", text: WRAP_UP_STOPPED_NOTE });
  } finally {
    await model.close();
  }
});

it("runs no more tool calls than a helper allows when one step asks for several", async () => {
  const model = await pagingModel({ heedsWrapUp: true, pagesPerStep: 7 });
  try {
    const { executeTool } = await runHelper(model.baseUrl);

    expect(executeTool).toHaveBeenCalledTimes(RUN_LIMITS.wrapUpAfterToolCalls);
  } finally {
    await model.close();
  }
});

// Krypton fork: after older results are shortened, the last reported usage plus several new results
// overstates the input. Measured against the run's budget instead of the model's window, that left a
// helper 1 output token, and it failed with "hit its output limit before writing a response".
it.each([
  [1_000_000, 10],
  [200_000, 20],
  [128_000, 10],
])(
  "keeps the whole output room on a %i window when a step returns %i large results",
  async (contextWindow, pagesPerStep) => {
    const model = await pagingModel({ heedsWrapUp: true, pagesPerStep });
    try {
      await runHelper(model.baseUrl, contextWindow);

      expect(Math.max(...model.sentTokens)).toBeLessThanOrEqual(RUN_LIMITS.contextBudgetTokens);
      expect(Math.min(...model.outputCaps)).toBe(DEFAULT_MODEL_MAX_TOKENS);
    } finally {
      await model.close();
    }
  },
);
