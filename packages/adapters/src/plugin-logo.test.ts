import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { pluginLogoDataUrl, sanitizeSvg } from "./plugin-logo.js";

const pngSize = async (dataUrl: string | null) => {
  expect(dataUrl).toMatch(/^data:image\/png;base64,/);
  const meta = await sharp(Buffer.from(dataUrl!.split(",")[1]!, "base64")).metadata();
  return [meta.width, meta.height];
};

describe("sanitizeSvg", () => {
  it("removes scripts, foreign HTML, handlers, entities and outside links", () => {
    const clean = sanitizeSvg(
      [
        '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY lol "lol">]>',
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)" viewBox="0 0 10 10">',
        "<script>alert(1)</script><script href='x.js'/>",
        "<foreignObject><div>html</div></foreignObject>",
        '<image xlink:href="https://evil.example/track.png"/>',
        '<use href="#shape"/><rect onclick=steal() style="fill:url(https://evil.example/x)" fill="url(#grad)"/>',
        '<image href="data:image/png;base64,AAAA"/>',
        "</svg>",
      ].join(""),
    );
    expect(clean).not.toBeNull();
    expect(clean).not.toMatch(/script|foreignObject|ENTITY|DOCTYPE|onload|onclick|evil\.example/i);
    expect(clean).toContain('href="#shape"');
    expect(clean).toContain('fill="url(#grad)"');
    expect(clean).toContain('href="data:image/png;base64,AAAA"');
  });

  it("refuses text that is not an SVG", () => {
    expect(sanitizeSvg("<html><body>logo</body></html>")).toBeNull();
    expect(sanitizeSvg("")).toBeNull();
  });
});

describe("pluginLogoDataUrl", () => {
  it("rasterises an SVG to a 128 px PNG at its real size", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#635bff"/></svg>';
    expect(await pngSize(await pluginLogoDataUrl(new TextEncoder().encode(svg)))).toEqual([
      128, 128,
    ]);
  });

  it("turns a raster logo into a 128 px PNG", async () => {
    const png = await sharp({
      create: { width: 300, height: 200, channels: 4, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    expect(await pngSize(await pluginLogoDataUrl(png))).toEqual([128, 128]);
  });

  it("refuses files over 256 KB and anything that is not an image", async () => {
    expect(await pluginLogoDataUrl(new Uint8Array(256 * 1024 + 1))).toBeNull();
    expect(await pluginLogoDataUrl(new TextEncoder().encode("<html>no</html>"))).toBeNull();
    expect(
      await pluginLogoDataUrl(
        new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script'),
      ),
    ).toBeNull();
  });
});
