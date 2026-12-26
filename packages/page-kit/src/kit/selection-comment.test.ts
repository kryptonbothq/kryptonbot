// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installSelectionComment } from "./selection-comment.js";

it("keeps whole emoji at the selection and fallback section limits", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const prefix = "a".repeat(199);
  const quote = prefix + "😀" + "b".repeat(797);
  host.textContent = quote + "😀tail";
  installSelectionComment(host, "Comment", new Map());
  const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
  try {
    window.getSelection()!.selectAllChildren(host);
    document.querySelector<HTMLButtonElement>(".rk-selection-comment")!.click();
    expect(post).toHaveBeenCalledWith(
      { type: "krypton-page:comment", section: prefix, text: quote + "…" },
      "*",
    );
  } finally {
    post.mockRestore();
    document.body.replaceChildren();
  }
});
