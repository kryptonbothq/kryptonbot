// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { PointSourceBlock } from "@krypton/contracts";

export function pointSourceNote({
  kind: _kind,
  imageArtifactId,
  ...source
}: PointSourceBlock): string {
  const json = JSON.stringify(imageArtifactId ? { ...source, image: "attached" } : source)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
  return `<screen_source>${json}</screen_source>`;
}
