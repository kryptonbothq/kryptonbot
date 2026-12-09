// Krypton fork, November 2026 (owner 2026-10-25): the Memories page's Graph view. The hub is the bot
// (or Shared); its memories sit around it, linked when they share topic words. Pick a memory to
// read it in full; editing and forgetting stay in the list.
import { Button } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMemo, useState } from "react";
import type { MemoryGraphInput } from "../lib/memory-graph";
import { buildMemoryGraph, MEMORY_GRAPH_SIZE } from "../lib/memory-graph";

const CENTER = MEMORY_GRAPH_SIZE / 2;

const short = (text: string, max = 22) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

export function MemoryGraphView({
  entries,
  hubLabel,
  onOpenList,
}: {
  entries: readonly MemoryGraphInput[];
  hubLabel: string;
  /** Back to the list, where the picked memory can be edited or forgotten. */
  onOpenList: () => void;
}) {
  const { t } = useLingui();
  const graph = useMemo(() => buildMemoryGraph(entries), [entries]);
  const [picked, setPicked] = useState<string | null>(null);
  const current = graph.nodes.find((node) => node.id === picked) ?? null;
  const linked = new Set(
    current
      ? graph.links.flatMap((link) =>
          link.from === current.id ? [link.to] : link.to === current.id ? [link.from] : [],
        )
      : [],
  );
  const at = new Map(graph.nodes.map((node) => [node.id, node]));

  return (
    <div className="mt-2 flex flex-col gap-2" data-testid="memory-graph">
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {/* biome-ignore lint/a11y/useSemanticElements: an <svg> cannot be a <fieldset>. */}
        <svg
          viewBox={`0 0 ${MEMORY_GRAPH_SIZE} ${MEMORY_GRAPH_SIZE}`}
          className="mx-auto block aspect-square w-full max-w-[480px]"
          role="group"
          aria-label={t`Memory graph of ${hubLabel}`}
        >
          {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: lines and the hub only, nothing focusable. */}
          <g aria-hidden="true">
            {graph.nodes.map((node) => (
              <line
                key={`hub-${node.id}`}
                x1={CENTER}
                y1={CENTER}
                x2={node.x}
                y2={node.y}
                className="stroke-border"
                strokeWidth={1}
              />
            ))}
            {graph.links.map((link) => {
              const from = at.get(link.from);
              const to = at.get(link.to);
              if (!from || !to) return null;
              const lit = current && (link.from === current.id || link.to === current.id);
              return (
                <line
                  key={`${link.from}-${link.to}`}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  className={lit ? "stroke-primary" : "stroke-primary/30"}
                  strokeWidth={lit ? 2 : 1 + Math.min(2, link.shared.length - 1)}
                  strokeDasharray={lit ? undefined : "3 3"}
                />
              );
            })}
            <circle cx={CENTER} cy={CENTER} r={34} className="fill-primary" />
            <text
              x={CENTER}
              y={CENTER}
              textAnchor="middle"
              dominantBaseline="central"
              className="fill-primary-foreground text-caption font-semibold"
            >
              {short(hubLabel, 12)}
            </text>
          </g>
          {graph.nodes.map((node) => {
            const active = node.id === current?.id;
            const near = linked.has(node.id);
            const below = node.y > CENTER;
            return (
              // biome-ignore lint/a11y/useSemanticElements: an SVG node cannot be a <button>.
              <g
                key={node.id}
                role="button"
                tabIndex={0}
                aria-pressed={active}
                aria-label={node.memory}
                className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-ring [&:focus-visible>circle]:stroke-[3]"
                onClick={() => setPicked(active ? null : node.id)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  setPicked(active ? null : node.id);
                }}
              >
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={active ? 11 : 8}
                  className={
                    active
                      ? "fill-primary stroke-primary"
                      : near
                        ? "fill-primary/40 stroke-primary"
                        : "fill-card stroke-primary/60"
                  }
                  strokeWidth={2}
                />
                <text
                  x={node.x}
                  y={node.y + (below ? 22 : -16)}
                  textAnchor="middle"
                  className={`text-caption ${active ? "fill-foreground font-medium" : "fill-muted-foreground"}`}
                >
                  {short(node.topics[0] ?? node.memory, 16)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-label text-muted-foreground">
        <Trans>
          The memories on this page around {hubLabel}. A line joins memories about the same topic.
        </Trans>
      </p>
      {current ? (
        <div
          aria-live="polite"
          className="flex flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-body"
          data-testid="memory-graph-detail"
        >
          <p dir="auto" className="whitespace-pre-wrap break-words">
            {current.memory}
          </p>
          {current.topics.length > 0 ? (
            <p className="text-label text-muted-foreground">
              <Trans>Topics: {current.topics.join(", ")}</Trans>
            </p>
          ) : null}
          <div>
            <Button type="button" size="sm" variant="outline" onClick={onOpenList}>
              <Trans>Edit in the list</Trans>
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-label text-muted-foreground">
          <Trans>Pick a memory to read it.</Trans>
        </p>
      )}
    </div>
  );
}
