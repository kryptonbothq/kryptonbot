// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveBotGlyph, CollaborationMarker } from "./CollaborationMarker";

describe("collaboration transcript markers", () => {
  it("shows a centred peer event with its avatar and full label", () => {
    const html = renderToString(
      <CollaborationMarker
        peerName="Research"
        color="#14B8A6"
        identity="research"
        label="Message from Research"
        onClick={() => undefined}
      />,
    );

    expect(html).toContain('data-testid="peer-receipt-chip"');
    expect(html).toContain('aria-label="Message from Research"');
    expect(html).toContain('class="flex min-w-0 max-w-full justify-center"');
    expect(html).toContain('class="inline-flex max-w-full');
    expect(html).toContain("truncate font-medium");
    expect(html).toContain("krypton-organic-avatar");
    expect(html).toContain("Message from Research");
    expect(html).not.toContain("{peer}");
    expect(html).not.toContain("peer-replies-toggle");
  });

  it("animates the active bot glyph from its run status", () => {
    const html = renderToString(
      <ActiveBotGlyph
        bots={[{ botId: "research", color: "#14B8A6", status: "running" }]}
        label="Searching the web: injury news"
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('data-working="true"');
    expect(html).toContain("krypton-mascot-avatar-body-working");
    expect(html).toContain('<span class="text-shimmer">Searching the web: injury news</span>');
  });

  it("keeps the same look and becomes a labelled button when it has tasks", () => {
    const bots = [{ botId: "research", color: "#14B8A6", status: "running" }];
    const plain = renderToString(<ActiveBotGlyph bots={bots} label="Working…" />);
    const withTasks = renderToString(
      <ActiveBotGlyph
        bots={bots}
        label="Working…"
        tasks={{ content: <p>rows</p>, ariaLabel: "Show running tasks (1)" }}
      />,
    );

    expect(plain).not.toContain("<button");
    expect(withTasks).toContain('aria-label="Show running tasks (1). Working…"');
    expect(withTasks).toContain("cursor-pointer");
    expect(withTasks).toContain("Working…");
    expect(withTasks).toContain("krypton-mascot-avatar-body-working");
  });
});
