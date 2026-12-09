// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PageLoading } from "./PageLoading";

// Krypton fork: the wait shows the animated Krypton mark, not a spinner svg.
it("stops the mark fading in when reduced motion is requested", () => {
  i18n.load("en", {});
  i18n.activate("en");
  const markup = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PageLoading />
    </I18nProvider>,
  );
  const spinner = new DOMParser()
    .parseFromString(markup, "text/html")
    .querySelector('[role="status"]');
  expect(spinner?.getAttribute("aria-label")).toBe("Loading…");
  expect(spinner?.innerHTML).toContain("motion-reduce:animate-none");
});
