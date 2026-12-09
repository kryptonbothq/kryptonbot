// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { SearchHit } from "@krypton/contracts";
import { normalizeSpaceSearchQuery } from "@krypton/core";
import { rpc } from "../api/api";

export async function querySpaceSearch(q: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const query = normalizeSpaceSearchQuery(q);
  if (!query) return [];
  const result = await rpc("search/query", { q: query }, { signal });
  return result.hits;
}
