import { cn, Popover, PopoverContent, PopoverTrigger } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import { AlertTriangle, Check, Circle, Info, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

/**
 * An (i) that opens on click, tap or Enter: a hover tooltip never reaches touch or keyboard
 * users, so the explanation lives in a small popover.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useLingui();
  return (
    <Popover>
      <PopoverTrigger
        aria-label={t`About ${label}`}
        className="-m-2 inline-grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Info className="size-4" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent className="max-w-72 text-body-sm leading-snug">{children}</PopoverContent>
    </Popover>
  );
}

/** A determinate bar with real progressbar semantics; motion stops for reduced-motion users. */
export function Progress({
  value,
  label,
  className,
}: {
  value: number;
  label: string;
  className?: string;
}) {
  const percent = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

export type TickState = "done" | "running" | "issues" | "waiting";

/** The status icon, never colour alone: every state has its own shape and a text label. */
export function Tick({ state }: { state: TickState }) {
  const { t } = useLingui();
  const label =
    state === "done"
      ? t`Done`
      : state === "running"
        ? t`In progress`
        : state === "issues"
          ? t`Needs attention`
          : t`Waiting`;
  return (
    <span className="inline-grid size-5 shrink-0 place-items-center" title={label}>
      {state === "done" ? (
        <Check className="size-4 text-success" aria-hidden="true" />
      ) : state === "running" ? (
        <Loader2
          className="size-4 animate-spin text-foreground motion-reduce:animate-none"
          aria-hidden="true"
        />
      ) : state === "issues" ? (
        <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
      ) : (
        <Circle className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function Card({
  title,
  description,
  info,
  children,
  testId,
}: {
  title: string;
  description?: ReactNode;
  info?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section
      data-testid={testId}
      aria-label={title}
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-body-lg font-medium text-foreground">{title}</h3>
          {description ? (
            <p className="mt-0.5 text-body-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {info}
      </div>
      {children}
    </section>
  );
}

export function InlineAlert({
  tone = "neutral",
  children,
  action,
}: {
  tone?: "neutral" | "warning" | "error" | "success";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-body-sm",
        tone === "warning" && "border-warning/40 bg-warning/10",
        tone === "error" && "border-destructive/40 bg-destructive/10",
        tone === "success" && "border-success/40 bg-success/10",
        tone === "neutral" && "border-border bg-muted/40",
      )}
    >
      <div className="min-w-0 flex-1 text-foreground">{children}</div>
      {action}
    </div>
  );
}
