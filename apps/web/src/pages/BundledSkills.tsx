// Krypton fork, October 2026: the bundled skill catalog, attached per bot.

import type { BundledSkill } from "@krypton/contracts";
import { Skeleton, Switch } from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useId, useRef, useState } from "react";
import { rpc } from "../lib/query/rpc";

function withBot(skill: BundledSkill, botId: string, attached: boolean): BundledSkill {
  const others = skill.botIds.filter((id) => id !== botId);
  return { ...skill, botIds: attached ? [...others, botId] : others };
}

/** Skills bundled with every install. A bot sees one only after it is switched on here. */
export function BundledSkills({ botId }: { botId: string }) {
  const { t } = useLingui();
  const ids = useId();
  const [skills, setSkills] = useState<BundledSkill[] | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    setSkills(null);
    setError(null);
    setPending(new Set());
    void (async () => {
      try {
        const list = await rpc.agentSkills.bundled.list();
        if (current === generation.current) setSkills(list);
      } catch {
        if (current !== generation.current) return;
        setSkills([]);
        setError(t`Could not load`);
      }
    })();
    return () => {
      generation.current += 1;
    };
  }, [botId, t]);

  const categoryLabel: Record<string, string> = {
    design: t`Design`,
    engineering: t`Engineering`,
    process: t`Process`,
    writing: t`Writing`,
    support: t`Support`,
    documents: t`Documents`,
  };

  async function toggle(skill: BundledSkill, attached: boolean) {
    if (pending.has(skill.slug)) return;
    // A switch to another bot mid-request must not land this result on that bot's panel.
    const current = generation.current;
    const apply = (on: boolean) =>
      setSkills((list) =>
        list ? list.map((row) => (row.slug === skill.slug ? withBot(row, botId, on) : row)) : list,
      );
    setPending((set) => new Set(set).add(skill.slug));
    setError(null);
    apply(attached);
    try {
      const input = { botId, slug: skill.slug };
      await (attached
        ? rpc.agentSkills.bundled.attach(input)
        : rpc.agentSkills.bundled.detach(input));
    } catch {
      if (current !== generation.current) return;
      apply(!attached);
      setError(t`Could not update skill`);
    } finally {
      if (current === generation.current) {
        setPending((set) => {
          const next = new Set(set);
          next.delete(skill.slug);
          return next;
        });
      }
    }
  }

  const sorted = [...(skills ?? [])].sort(
    (a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  );
  return (
    <div data-testid="bot-knowledge-bundled-skills">
      <p className="px-2.5 pb-2 text-body-sm text-muted-foreground">
        <Trans>
          Popular skills bundled with every install. Only the ones switched on reach this bot.
        </Trans>
      </p>
      {error ? (
        <div role="alert" className="px-2.5 pb-2 text-body-sm text-destructive">
          {error}
        </div>
      ) : null}
      {skills === null ? <Skeleton className="h-10 w-full" /> : null}
      {skills?.length === 0 && !error ? (
        <div className="px-2.5 py-1 text-body text-muted-foreground">
          <Trans>No bundled skills</Trans>
        </div>
      ) : null}
      {sorted.map((skill, index) => {
        const labelId = `${ids}-${skill.slug}`;
        const descriptionId = `${labelId}-description`;
        const firstOfCategory = index === 0 || sorted[index - 1]?.category !== skill.category;
        return (
          <div key={skill.slug}>
            {firstOfCategory ? (
              <div className="px-2.5 pt-3 pb-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">
                {categoryLabel[skill.category] ?? skill.category}
              </div>
            ) : null}
            <div className="flex items-start gap-3 rounded-lg px-2.5 py-2 hover:bg-muted/50">
              <div className="min-w-0 flex-1">
                <div id={labelId} className="truncate text-body text-foreground" dir="auto">
                  {skill.name}
                </div>
                <div
                  id={descriptionId}
                  className="mt-0.5 line-clamp-2 text-body-sm text-muted-foreground"
                  dir="auto"
                >
                  {skill.description}
                </div>
                <div className="mt-1 text-caption text-muted-foreground/80">
                  {skill.license} · {skill.sourceRepo}
                </div>
              </div>
              <Switch
                className="mt-0.5 shrink-0"
                checked={skill.botIds.includes(botId)}
                aria-disabled={pending.has(skill.slug)}
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                onCheckedChange={(checked) => void toggle(skill, checked)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
