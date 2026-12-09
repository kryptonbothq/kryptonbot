// Modified for the Krypton fork, November 2026: message actions under the bubble on its edge.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageHoverMetadata } from "./MessageHoverMetadata";

const render = (side: "start" | "end", pinned = false) =>
  renderToStaticMarkup(
    <MessageHoverMetadata pinned={pinned} side={side}>
      <div data-testid="message-actions" />
    </MessageHoverMetadata>,
  );

describe("MessageHoverMetadata", () => {
  it("puts bot actions in their own row under the bubble, on the far (end) edge", () => {
    const html = render("end");
    expect(html).toContain('data-testid="message-hover-rail"');
    expect(html).toContain("w-full");
    expect(html).toContain("justify-end");
    expect(html).not.toContain("absolute");
    expect(html).toContain("opacity-0");
    expect(html).toContain("@media(hover:hover)_and_(pointer:fine)");
    expect(html).toContain("group-hover/message:opacity-100");
    expect(html).toContain("focus-within:opacity-100");
  });

  it("puts user actions under the bubble on the far (start) edge", () => {
    const html = render("start");
    expect(html).toContain("justify-start");
    expect(html).not.toContain("absolute");
  });

  it("pins the row open while a nested menu is active", () => {
    const html = render("end", true);
    expect(html).toContain("pointer-events-auto opacity-100");
    expect(html).not.toContain("group-hover/message:opacity-100");
  });
});
