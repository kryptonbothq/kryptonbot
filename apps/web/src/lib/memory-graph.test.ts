// Krypton fork, November 2026: the Memories Graph view's layout and topic links.
import { describe, expect, it } from "vitest";
import { buildMemoryGraph, MEMORY_GRAPH_SIZE, memoryTopicWords } from "./memory-graph";

describe("memoryTopicWords", () => {
  it("keeps longer words in any script, lower case, without stop words", () => {
    expect([...memoryTopicWords("The client prefers Stripe invoices, שלום עולם")]).toEqual([
      "client",
      "stripe",
      "invoices",
      "שלום",
      "עולם",
    ]);
  });
});

describe("buildMemoryGraph", () => {
  it("is empty without memories", () => {
    expect(buildMemoryGraph([])).toEqual({ nodes: [], links: [] });
  });

  it("puts every memory on the ring and links only memories that share a topic", () => {
    const graph = buildMemoryGraph([
      { id: "a", memory: "Invoices go out on Friday" },
      { id: "b", memory: "Friday invoices need approval" },
      { id: "c", memory: "Logo colors are teal" },
    ]);
    const center = MEMORY_GRAPH_SIZE / 2;
    expect(graph.nodes[0]).toMatchObject({ id: "a", x: center, y: center - 150 });
    for (const node of graph.nodes)
      expect(Math.round(Math.hypot(node.x - center, node.y - center))).toBe(150);
    expect(graph.links).toEqual([{ from: "a", to: "b", shared: ["invoices", "friday"] }]);
    expect(graph.nodes[0]?.topics).toEqual(["invoices", "friday"]);
    expect(graph.nodes[2]?.topics).toEqual([]);
  });

  it("caps each memory at three links, strongest first", () => {
    const graph = buildMemoryGraph(
      Array.from({ length: 8 }, (_, index) => ({
        id: `m${index}`,
        memory: `shared topic ${index}`,
      })),
    );
    const degree = new Map<string, number>();
    for (const link of graph.links)
      for (const id of [link.from, link.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
    expect(Math.max(...degree.values())).toBeLessThanOrEqual(3);
  });
});
