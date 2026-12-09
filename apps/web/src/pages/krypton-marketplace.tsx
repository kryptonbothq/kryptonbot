// Krypton fork, October 2026: the Bot Marketplace page (presets) and the free skills catalog.
import type { Bot } from "@krypton/contracts";
import {
  buttonVariants,
  NativeSelect,
  NativeSelectOption,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@krypton/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { KryptonMarketplace, useKryptonPresets } from "../components/krypton-marketplace";
import { rpc } from "../lib/query/rpc";
import { BundledSkills } from "./BundledSkills";
import { WindowChrome } from "../components/WindowChrome";

export const KRYPTON_MARKETPLACE_PATH = "/app/marketplace";

export function KryptonMarketplacePage() {
  const { t } = useLingui();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "skills" ? "skills" : "bots";
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <WindowChrome />
      <header className="titlebar-clear-right flex items-center gap-3 border-b py-3 pl-4 [--inset-right:1rem]">
        <Link
          to="/app"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label={t`Back`}
        >
          <ChevronLeft className="rtl:rotate-180" />
        </Link>
        <h1 className="flex-1 font-medium">
          <Trans>Bot Marketplace</Trans>
        </h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto w-full max-w-3xl">
          <Tabs
            value={tab}
            onValueChange={(value) => setParams(value === "skills" ? { tab: "skills" } : {})}
          >
            <TabsList>
              <TabsTrigger value="bots">
                <Trans>Bots</Trans>
              </TabsTrigger>
              <TabsTrigger value="skills" data-testid="marketplace-skills-tab">
                <Trans>Skills</Trans>
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="mt-4">{tab === "bots" ? <BotsTab /> : <SkillsTab />}</div>
        </div>
      </main>
    </div>
  );
}

function BotsTab() {
  const presets = useKryptonPresets();
  const [params] = useSearchParams();
  return (
    <>
      <p className="mb-3 text-body text-muted-foreground">
        <Trans>Use Chief to create your roster.</Trans>
      </p>
      <KryptonMarketplace state={presets} initialPresetId={params.get("bot")} />
    </>
  );
}

/** Upstream's bundled skills, switched on per bot. Free with every install, no limits. */
function SkillsTab() {
  const { t } = useLingui();
  const id = useId();
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [botId, setBotId] = useState("");
  useEffect(() => {
    rpc.bots
      .list()
      .then((list) => {
        setBots(list);
        setBotId((current) => current || list[0]?.id || "");
      })
      .catch(() => setBots([]));
  }, []);
  if (bots && bots.length === 0) {
    return (
      <p className="text-body text-muted-foreground">
        <Trans>Add a bot first, then switch on skills for it.</Trans>
      </p>
    );
  }
  return (
    <div data-testid="marketplace-skills">
      <p className="mb-3 text-body text-muted-foreground">
        <Trans>Every skill is free. Pick a bot, then switch on what it should know.</Trans>
      </p>
      <label htmlFor={`${id}-bot`} className="mb-3 flex items-center gap-2 text-body">
        <span className="shrink-0 font-medium">
          <Trans>Bot</Trans>
        </span>
        <NativeSelect
          id={`${id}-bot`}
          value={botId}
          aria-label={t`Bot`}
          onChange={(event) => setBotId(event.target.value)}
        >
          {(bots ?? []).map((bot) => (
            <NativeSelectOption key={bot.id} value={bot.id}>
              {bot.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      {botId ? <BundledSkills botId={botId} /> : null}
    </div>
  );
}
