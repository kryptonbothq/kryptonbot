// Krypton fork, October 2026: Bot Marketplace, Apps and Memory steps between the model and Chief.
// Bots picked here are requested from Chief, which creates them with the best model. The Apps step
// lists the open-source catalog (connectable) and Krypton Cloud's apps as upsell cards.
import { Button, buttonVariants } from "@krypton/ui-web";
import { Trans } from "@lingui/react/macro";
import { Brain, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KryptonCatalogApps } from "../components/krypton-catalog-apps";
import { KryptonMarketplace, useKryptonPresets } from "../components/krypton-marketplace";
import { KryptonTryCloud } from "../components/krypton-try-cloud";
import { PageLoading } from "../components/PageLoading";
import { CHIEF_PRESET } from "../lib/krypton-catalog";
import {
  kryptonUpgradeTarget,
  useKryptonClientConfig,
  useKryptonFeatures,
} from "../lib/krypton-features";

const SELF_HOST_MEMORY_DOCS =
  "https://github.com/kryptonbothq/kryptonbot/blob/main/docs/self-host.md#self-hosted-memory";

/**
 * Upstream onboarding asks once before it creates Chief; these steps run first. A reload lands
 * here again (nothing is stored), and a step never blocks: every one can be skipped.
 */
export function useKryptonOnboarding(resume: () => void) {
  const [active, setActive] = useState(false);
  const done = useRef(false);
  return {
    active,
    /** True when the Krypton steps take over instead of opening Chief now. */
    intercept(): boolean {
      if (done.current) return false;
      setActive(true);
      return true;
    },
    finish() {
      done.current = true;
      setActive(false);
      resume();
    },
  };
}

// "cloud" is the self-host last step that shows what Cloud adds.
type Step = "bots" | "apps" | "memory" | "cloud";

export function KryptonOnboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<Step>("bots");
  const [finishing, setFinishing] = useState(false);
  // Requests go to Chief now and wait in its chat; Open Chief at the end shows them.
  const presets = useKryptonPresets({ openChief: false });
  const features = useKryptonFeatures();
  const config = useKryptonClientConfig();
  const upgrade = kryptonUpgradeTarget(features, config);
  const appsUpgrade = kryptonUpgradeTarget(features, config, "mcp");
  const selfHost = !features.cloud && !config.cloud;
  const steps: Step[] = selfHost ? ["bots", "apps", "memory", "cloud"] : ["bots", "apps", "memory"];
  const last = steps[steps.length - 1];
  const index = Math.max(0, steps.indexOf(step));
  const skip = config.loaded && !config.onboardingSteps;

  useEffect(() => {
    if (skip) onDone();
  }, [skip]);

  async function finish() {
    setFinishing(true);
    // Chief with bot management on; upstream then reuses it by its spawn key and opens it.
    if (!presets.created(CHIEF_PRESET)) await presets.add(CHIEF_PRESET);
    onDone();
  }

  if (!config.loaded || skip) return <PageLoading />;

  return (
    <div className="min-h-full bg-background px-4 py-10 sm:px-6 sm:py-12">
      <div className="mx-auto w-full max-w-[560px]" data-testid={`krypton-onboarding-${step}`}>
        <p className="text-label text-muted-foreground" aria-live="polite">
          <Trans>
            Step {index + 1} of {steps.length}
          </Trans>
        </p>
        {step === "bots" ? (
          <section aria-labelledby="krypton-step-title">
            <h1 id="krypton-step-title" className="mt-1 text-heading1 font-medium sm:text-display">
              <Trans>Pick your bots</Trans>
            </h1>
            <p className="mt-1 mb-6 text-body text-muted-foreground">
              <Trans>Use Chief to create your roster.</Trans>
            </p>
            <KryptonMarketplace state={presets} />
          </section>
        ) : null}
        {step === "apps" ? (
          <section aria-labelledby="krypton-step-title">
            <h1 id="krypton-step-title" className="mt-1 text-heading1 font-medium sm:text-display">
              <Trans>Connect apps</Trans>
            </h1>
            <p className="mt-1 mb-6 text-body text-muted-foreground">
              {selfHost ? (
                <Trans>One-click apps come with Krypton Bot Cloud.</Trans>
              ) : (
                <Trans>Connect now or later from Connect apps.</Trans>
              )}
            </p>
            <KryptonCatalogApps upgrade={appsUpgrade} />
          </section>
        ) : null}
        {step === "memory" ? (
          <section aria-labelledby="krypton-step-title">
            <h1 id="krypton-step-title" className="mt-1 text-heading1 font-medium sm:text-display">
              <Trans>Memory</Trans>
            </h1>
            <MemoryStep
              connected={features.cloud && features.features.supermemory}
              selfHost={selfHost}
              upgrade={upgrade}
            />
          </section>
        ) : null}
        {step === "cloud" ? (
          <section aria-labelledby="krypton-step-title">
            <h1 id="krypton-step-title" className="mt-1 text-heading1 font-medium sm:text-display">
              <Trans>Try the cloud version</Trans>
            </h1>
            <p className="mt-1 text-body text-muted-foreground">
              <Trans>Self-hosting stays free. Cloud adds:</Trans>
            </p>
            <KryptonTryCloud cloudUrl={config.cloudUrl} />
          </section>
        ) : null}
        <div className="mt-8 flex items-center justify-between gap-3">
          {index > 0 ? (
            <Button variant="ghost" onClick={() => setStep(steps[index - 1] as Step)}>
              <Trans>Back</Trans>
            </Button>
          ) : (
            <span />
          )}
          {step === last ? (
            <Button
              variant={step === "cloud" ? "ghost" : "default"}
              disabled={finishing || presets.loading}
              onClick={() => void finish()}
            >
              {step === "cloud" ? <Trans>Skip</Trans> : <Trans>Open Chief</Trans>}
            </Button>
          ) : (
            <Button onClick={() => setStep(steps[index + 1] as Step)}>
              <Trans>Continue</Trans>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function MemoryStep({
  connected,
  selfHost,
  upgrade,
}: {
  connected: boolean;
  selfHost: boolean;
  upgrade: { href: string; external: boolean };
}) {
  if (connected) {
    return (
      <div className="mt-6 rounded-xl border border-border p-4" data-testid="memory-connected">
        <p className="flex items-center gap-2 text-body font-medium">
          <Check size={16} className="text-success" aria-hidden="true" />
          <Trans>Supermemory connected</Trans>
        </p>
        <p className="mt-1 text-body text-muted-foreground">
          <Trans>
            Your bots remember what matters. Memory is private to this workspace and encrypted.
          </Trans>
        </p>
      </div>
    );
  }
  return (
    <div className="mt-6 rounded-xl border border-border p-4" data-testid="memory-locked">
      <p className="flex items-center gap-2 text-body font-medium">
        <Brain size={16} className="text-muted-foreground" aria-hidden="true" />
        <Trans>Unlock built-in memory</Trans>
      </p>
      <p className="mt-1 text-body text-muted-foreground">
        <Trans>Bots remember people, projects and preferences across chats.</Trans>
      </p>
      <a
        className={`${buttonVariants({ size: "sm" })} mt-3`}
        href={upgrade.href}
        {...(upgrade.external ? { target: "_blank", rel: "noreferrer" } : {})}
      >
        {selfHost ? <Trans>Get the cloud version</Trans> : <Trans>Upgrade</Trans>}
      </a>
      {selfHost ? (
        <p className="mt-3 text-label text-muted-foreground">
          <Trans>
            Self-hosting? Run your own Supermemory.{" "}
            <a
              className="underline underline-offset-2 hover:text-foreground"
              href={SELF_HOST_MEMORY_DOCS}
              target="_blank"
              rel="noreferrer"
            >
              Read the docs
            </a>
          </Trans>
        </p>
      ) : null}
    </div>
  );
}
