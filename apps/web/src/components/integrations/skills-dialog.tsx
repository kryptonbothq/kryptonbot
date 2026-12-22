// Modified for the Krypton fork, October 2026: tabs (Your skills | Browse) and header actions so the catalog is reachable without scrolling.
import { useTimeout } from "@krypton/chat-ui/hooks";
import type { CapabilityInstall, PluginMarketplaceEntry } from "@krypton/contracts";
import {
  BUILD_A_PLUGIN_DOCS_URL,
  browseSkillPacks,
  filterSkillDirectoryResults,
  installedPluginSelection,
  pluginSkillCount,
  SKILL_DIRECTORY_DEBOUNCE_MS,
  skillDirectoryQuery,
  skillPacks,
} from "@krypton/core";
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  SectionHeading,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@krypton/ui-web";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LayoutTemplate, Plus, Sparkles, X } from "lucide-react";
import { useRef, useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import { AgentSkills } from "../../pages/space/KnowledgeSection";
import type { PluginSelection } from "./plugin-marketplace";
import { PluginDetail, PluginRow, pluginSelection } from "./plugin-marketplace";

const NO_ENTRIES: PluginMarketplaceEntry[] = [];
const NO_SERVERS: never[] = [];
const NOT_ASSIGNED = new Set<string>();
type SkillsTab = "mine" | "browse";

/** Your skills in this space, the skills plugins added, and skill packs to browse. */
export function SkillsDialog({
  onClose,
  onOpenTemplates,
  onCreateWithChat,
}: {
  onClose: () => void;
  onOpenTemplates?: () => void;
  onCreateWithChat?: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [directoryTerm, setDirectoryTerm] = useState("");
  const [selection, setSelection] = useState<PluginSelection | null>(null);
  const [importing, setImporting] = useState(false);
  const [gitSource, setGitSource] = useState("");
  const [tab, setTab] = useState<SkillsTab | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Bumped by the header "New skill" action: remounts the list with its editor open.
  const [newSkill, setNewSkill] = useState(0);
  const agentSkills = useQuery(queries.agentSkills.list.queryOptions());
  const ownCount = (agentSkills.data ?? []).filter((skill) => skill.source !== "plugin").length;
  const catalog = useQuery({
    ...queries.marketplace.catalog.queryOptions({ input: { query: "" } }),
    staleTime: (q) => (q.state.data?.unavailableRegistries.length ? 0 : 60_000),
    refetchOnMount: true,
  });
  const directorySearch = skillDirectoryQuery(query, directoryTerm);
  useTimeout(
    () => setDirectoryTerm(directorySearch.term),
    directorySearch.eligible && !directorySearch.requested ? SKILL_DIRECTORY_DEBOUNCE_MS : null,
    directorySearch.term,
  );
  const directory = useQuery({
    ...queries.marketplace.skillDirectorySearch.queryOptions({
      input: { query: directorySearch.term },
    }),
    enabled: directorySearch.requested,
    staleTime: 60_000,
    retry: false,
  });
  const installs = useQuery(queries.capabilities.list.queryOptions());
  const packs = skillPacks(catalog.data?.entries ?? NO_ENTRIES, query);
  const localSources = new Set(packs.map((entry) => entry.installedSource.toLowerCase()));
  const directoryResults = directorySearch.requested
    ? filterSkillDirectoryResults(directory.data?.results ?? [], localSources)
    : [];
  const waitingForDirectory =
    directorySearch.eligible &&
    (!directorySearch.requested || directory.isPending || directory.isFetching);
  const pluginInstalls = (installs.data ?? []).filter((row) => row.kind === "plugin");
  const allSkillSets = pluginInstalls.filter((row) => pluginSkillCount(row) !== 0);
  const needle = query.trim().toLowerCase();
  const skillSets = allSkillSets.filter((row) => row.name.toLowerCase().includes(needle));
  const installedSkillSources = new Set(allSkillSets.map((row) => row.source.toLowerCase()));
  const browsePacks = browseSkillPacks(packs, installedSkillSources, query);
  // Open on your skills when the space has some, otherwise straight on the catalog.
  const activeTab: SkillsTab =
    tab ?? (agentSkills.isPending || ownCount > 0 || allSkillSets.length ? "mine" : "browse");
  const catalogEntries = catalog.data?.entries ?? NO_ENTRIES;
  function installedSelection(install: CapabilityInstall): PluginSelection {
    return installedPluginSelection(install, catalogEntries);
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queries.capabilities.key() }),
      queryClient.invalidateQueries({ queryKey: queries.agentSkills.key() }),
    ]);
  }

  function back(onBack: () => void) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="-ms-2 text-muted-foreground"
        aria-label={t`Back`}
        onClick={onBack}
      >
        <ArrowLeft className="rtl:rotate-180" />
      </Button>
    );
  }

  function content() {
    if (selection)
      return (
        <PluginDetail
          key={selection.installId ?? selection.installedSource}
          selection={selection}
          installs={pluginInstalls}
          servers={NO_SERVERS}
          assigned={NOT_ASSIGNED}
          skillsOnly
          onBack={() => setSelection(null)}
          onChanged={refresh}
        />
      );
    if (importing)
      return (
        <div data-testid="skills-git-import" className="max-w-xl space-y-6">
          <div className="flex items-center gap-2">
            {back(() => setImporting(false))}
            <SectionHeading as="h2" variant="heading">
              <Trans>From GitHub</Trans>
            </SectionHeading>
          </div>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const source = gitSource.trim().replace(/\/$/, "");
              if (!source) return;
              setSelection({
                source,
                installedSource: source,
                name: source.split("/").pop() ?? source,
              });
            }}
          >
            <Field>
              <FieldLabel htmlFor="skills-git-url">
                <Trans>Plugin GitHub URL</Trans>
              </FieldLabel>
              <Input
                id="skills-git-url"
                aria-describedby="skills-git-url-description"
                value={gitSource}
                onChange={(event) => setGitSource(event.target.value)}
                placeholder="https://github.com/owner/plugin"
                maxLength={2048}
                autoFocus
              />
              <FieldDescription id="skills-git-url-description">
                <Trans>
                  Public GitHub repository or subfolder with a plugin.json (Agent Plugins, Claude,
                  or Cursor) or SKILL.md files.{" "}
                  <a
                    href={BUILD_A_PLUGIN_DOCS_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    Plugin format
                  </a>
                </Trans>
              </FieldDescription>
            </Field>
            <Button type="submit" disabled={!gitSource.trim()}>
              <Trans>Preview</Trans>
            </Button>
          </form>
        </div>
      );
    return (
      <>
        <TabsContent value="mine" keepMounted data-testid="your-skills" className="space-y-8">
          {skillSets.length ? (
            <div data-testid="plugin-skill-sets">
              {skillSets.map((install) => {
                const set = installedSelection(install);
                const count = pluginSkillCount(install);
                const description = set.description?.trim();
                return (
                  <Button
                    key={install.id}
                    variant="ghost"
                    type="button"
                    data-testid="plugin-skill-set"
                    onClick={() => setSelection(set)}
                    className="-mx-2.5 block h-auto w-[calc(100%+1.25rem)] justify-start whitespace-normal px-2.5 py-2.5 text-start"
                  >
                    <span className="flex w-full items-center justify-between gap-3">
                      <span
                        className="min-w-0 truncate text-body font-normal text-foreground"
                        dir="auto"
                      >
                        {set.name}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {install.organization ? (
                          <span className="text-body-sm text-muted-foreground">
                            <Trans>Organization</Trans>
                          </span>
                        ) : description && count && count > 1 ? (
                          <Badge
                            variant="secondary"
                            className="rounded-full px-1.5 py-0 text-caption font-normal text-muted-foreground"
                          >
                            <Plural value={count} one="# skill" other="# skills" />
                          </Badge>
                        ) : null}
                      </span>
                    </span>
                    {description ? (
                      <span
                        className="mt-0.5 block truncate text-body-sm text-muted-foreground"
                        dir="auto"
                      >
                        {description}
                      </span>
                    ) : count !== null ? (
                      <span className="mt-0.5 block truncate text-body-sm text-muted-foreground">
                        <Plural value={count} one="# skill" other="# skills" />
                      </span>
                    ) : null}
                  </Button>
                );
              })}
            </div>
          ) : null}
          <AgentSkills
            key={newSkill}
            query={query}
            startCreating={newSkill > 0}
            onCreateWithChat={onCreateWithChat}
            hideCreateButton
            hasExternalSkills={allSkillSets.length > 0}
          />
          {agentSkills.isSuccess && ownCount === 0 && !allSkillSets.length ? (
            <Button variant="outline" size="sm" onClick={() => setTab("browse")}>
              <Trans>Browse skill packs</Trans>
            </Button>
          ) : null}
          {installs.isLoadingError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 text-body text-muted-foreground"
            >
              <Trans>Could not load installed skill packs.</Trans>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void installs.refetch({ cancelRefetch: false })}
              >
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : null}
        </TabsContent>
        <TabsContent value="browse" keepMounted data-testid="skill-packs-section">
          {catalog.isPending ? (
            <div className="grid place-items-center py-10">
              <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
            </div>
          ) : null}
          {catalog.error || catalog.data?.unavailableRegistries.length ? (
            <div
              role="alert"
              className="mb-4 flex items-center gap-3 text-body text-muted-foreground"
            >
              <Trans>Some plugins could not be loaded.</Trans>
              <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : null}
          {browsePacks.length ? (
            <div data-testid="skill-packs" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {browsePacks.map((entry) => {
                const pack = pluginSelection(entry);
                return (
                  <PluginRow
                    key={entry.id}
                    name={entry.displayName}
                    description={entry.description}
                    logo={entry.logo}
                    site={pack.site}
                    category={entry.category}
                    fallbackIcon="skill"
                    installed={installedSkillSources.has(entry.installedSource.toLowerCase())}
                    onOpen={() => setSelection(pack)}
                  />
                );
              })}
            </div>
          ) : (
            <div data-testid="skill-packs" />
          )}
          {!catalog.isPending &&
          !catalog.error &&
          !catalog.data?.unavailableRegistries.length &&
          directorySearch.term !== "" &&
          packs.length === 0 &&
          directoryResults.length === 0 &&
          !waitingForDirectory &&
          !(directorySearch.requested && directory.isError) ? (
            <p role="status" className="text-muted-foreground/80">
              <Trans>No skills match your search.</Trans>
            </p>
          ) : null}
          {directorySearch.requested && directory.isError && !waitingForDirectory ? (
            <div
              role="alert"
              className="mt-4 flex items-center justify-center gap-3 text-body text-muted-foreground"
            >
              <Trans>Could not search skills.sh.</Trans>
              <Button variant="outline" size="sm" onClick={() => void directory.refetch()}>
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : null}
          {directoryResults.length ? (
            <div data-testid="skill-directory-results" className="mt-6">
              <SectionHeading as="h4" className="mb-1">
                skills.sh
              </SectionHeading>
              <p className="mb-2 text-body-sm text-muted-foreground">
                <Trans>Not reviewed by Krypton. Review the source before adding.</Trans>
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {directoryResults.map((entry) => {
                  const existing = skillSets.find(
                    (row) => row.source.toLowerCase() === entry.source.toLowerCase(),
                  );
                  return (
                    <PluginRow
                      key={entry.id}
                      name={entry.name}
                      description={entry.repository}
                      fallbackIcon="skill"
                      installed={Boolean(existing)}
                      onOpen={() =>
                        setSelection(
                          existing
                            ? installedSelection(existing)
                            : {
                                source: entry.source,
                                installedSource: entry.source,
                                name: entry.name,
                              },
                        )
                      }
                    />
                  );
                })}
              </div>
            </div>
          ) : null}
          {waitingForDirectory ? (
            <div className="mt-4 flex justify-center">
              <Spinner className="size-4 text-muted-foreground" aria-label={t`Searching…`} />
            </div>
          ) : null}
        </TabsContent>
      </>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        size="xl"
        // Type to filter at once; on touch, leave the keyboard closed until the field is tapped.
        initialFocus={(openType) => (openType === "touch" ? true : searchRef.current)}
        className="bg-card"
      >
        <Tabs
          value={activeTab}
          onValueChange={(value) => setTab(value as SkillsTab)}
          className="min-h-0 flex-1 gap-0"
        >
          <DialogHeader className="gap-4 px-4 pt-5 sm:px-8 sm:pt-7">
            <div className="flex items-center justify-between gap-2">
              <DialogTitle className="text-heading2 text-foreground">
                <Trans>Skills</Trans>
              </DialogTitle>
              <div className="flex items-center gap-1">
                {!selection && !importing && onCreateWithChat ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="skills-create-in-chat"
                    onClick={onCreateWithChat}
                  >
                    <Sparkles aria-hidden="true" />
                    <span className="sr-only sm:not-sr-only">
                      <Trans>Create in chat</Trans>
                    </span>
                  </Button>
                ) : null}
                {!selection && !importing && onOpenTemplates ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="open-bot-templates"
                    onClick={onOpenTemplates}
                  >
                    <LayoutTemplate />
                    <Trans>Templates</Trans>
                  </Button>
                ) : null}
                {!selection && !importing ? (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="skills-new"
                      onClick={() => {
                        setTab("mine");
                        setNewSkill((count) => count + 1);
                      }}
                    >
                      <Plus aria-hidden="true" />
                      <span className="sr-only sm:not-sr-only">
                        <Trans>New skill</Trans>
                      </span>
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setImporting(true)}>
                      <Trans>From GitHub</Trans>
                    </Button>
                  </>
                ) : null}
                <DialogClose
                  render={<Button variant="ghost" size="icon-sm" aria-label={t`Close skills`} />}
                >
                  <X />
                </DialogClose>
              </div>
            </div>
            {!selection && !importing ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <TabsList className="h-9 w-full sm:w-auto">
                  <TabsTrigger value="mine" className="px-3">
                    <Trans>Your skills</Trans>
                    {/* The space keeps the tab's accessible name "Your skills 20", not "Your skills20". */}{" "}
                    {agentSkills.isSuccess ? (
                      <span className="text-muted-foreground tabular-nums">{ownCount}</span>
                    ) : null}
                  </TabsTrigger>
                  <TabsTrigger value="browse" className="px-3">
                    <Trans>Browse</Trans>
                  </TabsTrigger>
                </TabsList>
                <Input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setDirectoryTerm("");
                  }}
                  aria-label={t`Search skills`}
                  placeholder={t`Search skills`}
                  maxLength={200}
                  className="h-9 rounded-xl sm:ms-auto sm:w-72"
                />
              </div>
            ) : null}
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-8 sm:px-8">{content()}</div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
