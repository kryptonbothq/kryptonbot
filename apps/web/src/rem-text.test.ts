import { describe, expect, it } from "vitest";
import { pxTextToRem, remText } from "./rem-text";

describe("pxTextToRem", () => {
  it("turns px text sizes and line heights into rem at a 16px root", () => {
    expect(pxTextToRem(".a{font-size:13px;line-height:18px}")).toBe(
      ".a{font-size:0.8125rem;line-height:1.125rem}",
    );
    expect(pxTextToRem(".b { font-size: 14.5px; }")).toBe(".b { font-size: 0.9063rem; }");
    expect(pxTextToRem(":root{--text-body1:14px;--text-body1--line-height:20px}")).toBe(
      ":root{--text-body1:0.875rem;--text-body1--line-height:1.25rem}",
    );
    expect(pxTextToRem(".c{font-size:calc(12px + 1vw)}")).toBe(".c{font-size:calc(0.75rem + 1vw)}");
  });

  it("leaves spacing, borders, media queries, selectors and unitless values alone", () => {
    const css =
      ".text-\\[13px\\]{padding:13px;border-width:1px;line-height:1.5;letter-spacing:0.01em}" +
      "@media (max-width:640px){.d{width:640px}}" +
      ":root{--text-shadow-sm:0px 1px 1px #000}";
    expect(pxTextToRem(css)).toBe(css);
  });

  it("transforms stylesheets only", () => {
    const plugin = remText();
    const transform = plugin.transform as (code: string, id: string) => { code: string } | null;
    expect(plugin.enforce).toBe("pre");
    expect(transform(".a{font-size:16px}", "/src/styles.css")?.code).toBe(".a{font-size:1rem}");
    expect(transform(".a{font-size:16px}", "/src/styles.css?inline")?.code).toBe(
      ".a{font-size:1rem}",
    );
    expect(transform(".a{font-size:16px}", "/src/styles.css?raw")).toBeNull();
    expect(transform("const fontSize = '16px'", "/src/app.tsx")).toBeNull();
    expect(transform(".a{color:red}", "/src/styles.css")).toBeNull();
  });
});
