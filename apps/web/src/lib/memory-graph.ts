// Krypton fork, November 2026 (owner 2026-10-25, "preview of memories in ui gone ... not graph"):
// the Memories page's Graph view. One hub (the bot or Shared) with its memories around it, and a
// link between two memories when they share topic words. Built from the page the list shows.

export type MemoryGraphInput = { id: string; memory: string };

export type MemoryGraphNode = {
  id: string;
  memory: string;
  x: number;
  y: number;
  /** Up to three topic words, most shared first. */
  topics: string[];
};

export type MemoryGraphLink = { from: string; to: string; shared: string[] };

export type MemoryGraph = { nodes: MemoryGraphNode[]; links: MemoryGraphLink[] };

/** The SVG's square viewBox side; the hub sits in its middle. */
export const MEMORY_GRAPH_SIZE = 400;
const RADIUS = 150;
/** Links per memory, strongest first, so a common word never draws a hairball. */
const MAX_LINKS_PER_NODE = 3;
const MIN_WORD = 4;

// ponytail: a short English stop list; other languages fall back to word length alone.
const STOP = new Set(
  "about above after again also always because been before being below between both could does doing during each from further have having here into itself just more most must never only other over same should some such than that their them then there these they this those through under until very want were what when where which while will with would your yours user user's prefers likes".split(
    " ",
  ),
);

/** Topic words of one memory: letters and digits in any script, lower case, no stop words. */
export function memoryTopicWords(text: string): Set<string> {
  const words = text.toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
  return new Set(words.filter((word) => word.length >= MIN_WORD && !STOP.has(word)));
}

/** Memories on a ring around the hub, linked by the topic words they share. */
export function buildMemoryGraph(entries: readonly MemoryGraphInput[]): MemoryGraph {
  const words = entries.map((entry) => memoryTopicWords(entry.memory));
  // How many memories use each word: a word only one memory has links nothing.
  const used = new Map<string, number>();
  for (const set of words) for (const word of set) used.set(word, (used.get(word) ?? 0) + 1);

  const candidates: Array<MemoryGraphLink & { a: number; b: number }> = [];
  for (let a = 0; a < entries.length; a++)
    for (let b = a + 1; b < entries.length; b++) {
      const shared = [...(words[a] ?? [])].filter((word) => words[b]?.has(word));
      if (shared.length > 0)
        candidates.push({ a, b, from: entries[a]!.id, to: entries[b]!.id, shared });
    }
  candidates.sort((x, y) => y.shared.length - x.shared.length);
  const degree = new Array<number>(entries.length).fill(0);
  const links: MemoryGraphLink[] = [];
  for (const link of candidates) {
    if ((degree[link.a] ?? 0) >= MAX_LINKS_PER_NODE || (degree[link.b] ?? 0) >= MAX_LINKS_PER_NODE)
      continue;
    degree[link.a] = (degree[link.a] ?? 0) + 1;
    degree[link.b] = (degree[link.b] ?? 0) + 1;
    links.push({ from: link.from, to: link.to, shared: link.shared });
  }

  const center = MEMORY_GRAPH_SIZE / 2;
  const nodes = entries.map((entry, index) => {
    // Start at the top and go clockwise; one memory sits straight above the hub.
    const angle = (index / Math.max(1, entries.length)) * 2 * Math.PI - Math.PI / 2;
    const topics = [...(words[index] ?? [])]
      .filter((word) => (used.get(word) ?? 0) > 1)
      .sort((x, y) => (used.get(y) ?? 0) - (used.get(x) ?? 0))
      .slice(0, 3);
    return {
      id: entry.id,
      memory: entry.memory,
      x: Math.round((center + RADIUS * Math.cos(angle)) * 10) / 10,
      y: Math.round((center + RADIUS * Math.sin(angle)) * 10) / 10,
      topics,
    };
  });
  return { nodes, links };
}
