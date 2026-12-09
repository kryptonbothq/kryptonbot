// Krypton fork, October 2026: the Memories page. Counts per bot, browse, search, add, edit and forget.
// November 2026 (owner 2026-10-25): a Graph view next to the list, over the same page of memories.

import type {
  MemoryBrowseCounts,
  MemoryBrowseEntry,
  MemoryBrowsePage,
  MemoryBrowseTarget,
} from "@krypton/contracts";
import { MEMORY_ENTRY_MAX_CHARS } from "@krypton/contracts";
import {
  Button,
  Input,
  NativeSelect,
  NativeSelectOption,
  Skeleton,
  Textarea,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import type { FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MemoryGraphView } from "../components/memory-graph-view";
import { formatRelativeTime } from "../lib/locale/relative-time";
import { rpc } from "../lib/query/rpc";

const SHARED = "shared";

function targetOf(key: string): MemoryBrowseTarget {
  return key === SHARED ? { kind: "shared" } : { kind: "bot", botId: key };
}

function countLabel(count: number | null): string {
  return count === null ? "—" : String(count);
}

/** A fresh list total replaces that target's count, so a change needs no extra count requests. */
function withCount(counts: MemoryBrowseCounts, key: string, total: number): MemoryBrowseCounts {
  return key === SHARED
    ? { ...counts, shared: total }
    : {
        ...counts,
        bots: counts.bots.map((bot) => (bot.botId === key ? { ...bot, count: total } : bot)),
      };
}

function MemoryRow({
  entry,
  busy,
  onSave,
  onForget,
}: {
  entry: MemoryBrowseEntry;
  busy: boolean;
  onSave: (content: string) => Promise<boolean>;
  onForget: () => Promise<void>;
}) {
  const { t } = useLingui();
  const textId = useId();
  const [mode, setMode] = useState<"view" | "edit" | "forget">("view");
  const [draft, setDraft] = useState(entry.memory);

  if (mode === "edit") {
    return (
      <li className="rounded-lg px-2.5 py-2">
        <Textarea
          aria-label={t`Memory`}
          disabled={busy}
          value={draft}
          maxLength={MEMORY_ENTRY_MAX_CHARS}
          onChange={(event) => setDraft(event.target.value)}
          className="min-h-24 text-body"
          dir="auto"
        />
        <div className="mt-2 flex gap-2">
          <Button
            type="button"
            size="sm"
            disabled={busy || !draft.trim() || draft.trim() === entry.memory.trim()}
            onClick={() => void onSave(draft).then((saved) => saved && setMode("view"))}
          >
            {busy ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setDraft(entry.memory);
              setMode("view");
            }}
          >
            <Trans>Cancel</Trans>
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li className="rounded-lg px-2.5 py-2 hover:bg-muted/50">
      <p
        id={textId}
        className="whitespace-pre-wrap break-words text-body text-foreground"
        dir="auto"
      >
        {entry.memory}
      </p>
      {mode === "forget" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-body-sm">
          <span className="text-muted-foreground">
            <Trans>Forget this memory? Bots stop recalling it.</Trans>
          </span>
          <Button
            type="button"
            size="xs"
            variant="destructive"
            disabled={busy}
            aria-describedby={textId}
            onClick={() => void onForget()}
          >
            <Trans>Forget</Trans>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => setMode("view")}
          >
            <Trans>Cancel</Trans>
          </Button>
        </div>
      ) : (
        <div className="mt-1 flex items-center gap-1 text-label text-muted-foreground">
          {entry.updatedAt ? (
            <span className="mr-1">{formatRelativeTime(entry.updatedAt)}</span>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            aria-describedby={textId}
            onClick={() => {
              setDraft(entry.memory);
              setMode("edit");
            }}
          >
            <Trans>Edit</Trans>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            aria-describedby={textId}
            onClick={() => setMode("forget")}
          >
            <Trans>Forget</Trans>
          </Button>
        </div>
      )}
    </li>
  );
}

/** What the Space's bots remember in the connected memory provider. */
export function MemoryBrowser() {
  const { t } = useLingui();
  const ids = useId();
  const [counts, setCounts] = useState<MemoryBrowseCounts | null>(null);
  const [targetKey, setTargetKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [queryDraft, setQueryDraft] = useState("");
  // Keyed by target, page and query: a reload keeps the rows on screen, a new view never shows old ones.
  const [result, setResult] = useState<{ key: string; page: MemoryBrowsePage } | null>(null);
  const [addDraft, setAddDraft] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [view, setView] = useState<"list" | "graph">("list");
  const generation = useRef(0);
  const busyRef = useRef(false);

  const loadCounts = useCallback(async () => {
    try {
      const next = await rpc.memory.browse.counts();
      setCounts(next);
      if (!next.available) return;
      setTargetKey(
        (current) => current ?? next.bots[0]?.botId ?? (next.canOpenShared ? SHARED : null),
      );
    } catch {
      setCounts(
        (current) => current ?? { available: false, canOpenShared: false, shared: null, bots: [] },
      );
      setError(t`Could not load`);
    }
  }, [t]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  useEffect(() => {
    if (!targetKey) return;
    const key = `${targetKey}|${page}|${query}`;
    const current = ++generation.current;
    void (async () => {
      try {
        const next = await rpc.memory.browse.list({
          target: targetOf(targetKey),
          page,
          ...(query ? { query } : {}),
        });
        if (current !== generation.current) return;
        setResult({ key, page: next });
        setError(null);
        if (query) return;
        setCounts((value) => value && withCount(value, targetKey, next.total));
        // The last memory on the last page was forgotten: step back to a page that still has rows.
        if (next.entries.length === 0 && page > 1) setPage(Math.max(1, next.totalPages));
      } catch {
        if (current !== generation.current) return;
        setResult({ key, page: { entries: [], page, totalPages: 0, total: 0 } });
        setError(t`Could not load`);
      }
    })();
    return () => {
      generation.current += 1;
    };
  }, [targetKey, page, query, reloads, t]);

  if (counts === null) return <Skeleton className="mt-6 h-10 w-full" />;
  if (!counts.available) {
    return error ? (
      <div role="alert" className="mt-6 text-body-sm text-destructive">
        {error}
      </div>
    ) : null;
  }

  async function change(key: string, run: () => Promise<unknown>, failure: string) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    setError(null);
    try {
      await run();
      setReloads((value) => value + 1);
      return true;
    } catch (err) {
      setError(err instanceof Error && err.message ? `${failure}: ${err.message}` : failure);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPage(1);
    setQuery(queryDraft.trim());
  }

  const target = targetKey ? targetOf(targetKey) : null;
  const shown = result && result.key === `${targetKey}|${page}|${query}` ? result.page : null;
  const totalPages = shown?.totalPages ?? 0;

  return (
    <section className="mt-6" aria-labelledby={`${ids}-heading`} data-testid="memory-browser">
      <div
        id={`${ids}-heading`}
        className="text-body-sm uppercase tracking-[0.08em] text-muted-foreground"
      >
        <Trans>Memories</Trans>
      </div>
      <p className="mt-1 text-body-sm text-muted-foreground/80">
        <Trans>What your bots remember. Changes apply the next time a bot recalls.</Trans>
      </p>

      {counts.bots.length === 0 && !counts.canOpenShared ? (
        <p className="mt-3 text-body text-muted-foreground">
          <Trans>Nothing remembered yet</Trans>
        </p>
      ) : (
        <>
          <NativeSelect
            aria-label={t`Show memories of`}
            className="mt-3 w-full"
            value={targetKey ?? ""}
            disabled={busy !== null}
            onChange={(event) => {
              setTargetKey(event.target.value);
              setPage(1);
              setQuery("");
              setQueryDraft("");
              setError(null);
            }}
          >
            {counts.canOpenShared ? (
              <NativeSelectOption value={SHARED}>
                {t`Shared`} ({countLabel(counts.shared)})
              </NativeSelectOption>
            ) : null}
            {counts.bots.map((bot) => (
              <NativeSelectOption key={bot.botId} value={bot.botId}>
                {bot.name} ({countLabel(bot.count)})
              </NativeSelectOption>
            ))}
          </NativeSelect>

          <form className="mt-2 flex gap-2" onSubmit={search}>
            <Input
              type="search"
              aria-label={t`Search memories`}
              placeholder={t`Search memories`}
              value={queryDraft}
              maxLength={500}
              onChange={(event) => setQueryDraft(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!queryDraft.trim() && !query}>
              <Trans>Search</Trans>
            </Button>
            {query ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setQuery("");
                  setQueryDraft("");
                  setPage(1);
                  setError(null);
                }}
              >
                <Trans>Clear</Trans>
              </Button>
            ) : null}
          </form>

          <div className="mt-2 flex items-start gap-2">
            <Textarea
              aria-label={t`Add a memory`}
              placeholder={t`Add a memory`}
              value={addDraft}
              maxLength={MEMORY_ENTRY_MAX_CHARS}
              disabled={busy !== null}
              onChange={(event) => setAddDraft(event.target.value)}
              className="min-h-10 text-body"
              dir="auto"
            />
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null || !addDraft.trim() || !target}
              onClick={() => {
                if (!target) return;
                void change(
                  "add",
                  () => rpc.memory.browse.add({ target, content: addDraft }),
                  t`Could not save`,
                ).then((saved) => saved && setAddDraft(""));
              }}
            >
              <Trans>Add</Trans>
            </Button>
          </div>

          {error ? (
            <div role="alert" className="mt-2 text-body-sm text-destructive">
              {error}
            </div>
          ) : null}

          <fieldset className="mt-3 inline-flex rounded-lg border border-border p-0.5 text-body-sm">
            <legend className="sr-only">
              <Trans>Show as</Trans>
            </legend>
            {(
              [
                ["list", t`List`],
                ["graph", t`Graph`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className={`rounded-md px-3 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-ring ${view === value ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                data-testid={`memory-view-${value}`}
              >
                {label}
              </button>
            ))}
          </fieldset>

          {shown === null ? <Skeleton className="mt-3 h-10 w-full" /> : null}
          {shown?.entries.length === 0 && !error ? (
            <p className="mt-3 px-2.5 text-body text-muted-foreground">
              {query ? <Trans>No results</Trans> : <Trans>Nothing remembered yet</Trans>}
            </p>
          ) : null}
          {view === "graph" && shown && shown.entries.length > 0 && targetKey ? (
            <MemoryGraphView
              entries={shown.entries}
              hubLabel={
                targetKey === SHARED
                  ? t`Shared`
                  : (counts.bots.find((bot) => bot.botId === targetKey)?.name ?? t`This bot`)
              }
              onOpenList={() => setView("list")}
            />
          ) : null}
          {view === "list" && shown && shown.entries.length > 0 && target ? (
            <ul className="mt-2 flex flex-col gap-0.5">
              {shown.entries.map((entry) => (
                <MemoryRow
                  key={entry.id}
                  entry={entry}
                  busy={busy !== null}
                  onSave={(content) =>
                    change(
                      entry.id,
                      () => rpc.memory.browse.update({ target, id: entry.id, content }),
                      t`Could not save`,
                    )
                  }
                  onForget={async () => {
                    await change(
                      entry.id,
                      () => rpc.memory.browse.remove({ target, id: entry.id }),
                      t`Could not forget the memory`,
                    );
                  }}
                />
              ))}
            </ul>
          ) : null}

          {!query && totalPages > 1 ? (
            <nav
              aria-label={t`Memories`}
              className="mt-2 flex items-center justify-between text-body-sm text-muted-foreground"
            >
              <span>{t`Page ${page} of ${totalPages}`}</span>
              <span className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || shown === null}
                  onClick={() => setPage((value) => value - 1)}
                >
                  <Trans>Previous</Trans>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages || shown === null}
                  onClick={() => setPage((value) => value + 1)}
                >
                  <Trans>Next</Trans>
                </Button>
              </span>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}
