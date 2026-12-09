// Krypton fork, October 2026: which bots may use one MCP server, read and written the same way as
// the MCP servers dialog (pages/McpServersOverlay.tsx setServerBots). An app's Manage sheet in
// Integrations uses it so customers pick bots without the developer dialog.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSpaceQueries } from "./query/query";
import { rpc } from "./query/rpc";

export function useMcpServerBots(serverId: string | undefined) {
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const botsQuery = useQuery({ ...queries.bots.list.queryOptions(), enabled: Boolean(serverId) });
  const assignmentsOptions = queries.mcp.assignments.all.queryOptions();
  const assignmentsQuery = useQuery({ ...assignmentsOptions, enabled: Boolean(serverId) });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const bots = useMemo(
    () => (botsQuery.data ?? []).filter((bot) => !bot.archivedAt),
    [botsQuery.data],
  );
  const assignments = assignmentsQuery.data ?? [];
  const assigned = bots
    .filter((bot) =>
      assignments.some((entry) => entry.botId === bot.id && entry.serverId === serverId),
    )
    .map((bot) => bot.id);
  // replace() overwrites a bot's whole list, so changes wait for a fresh read of every assignment.
  const ready =
    Boolean(serverId) && assignmentsQuery.isSuccess && !assignmentsQuery.isFetching && !saving;

  /** Gives exactly `botIds` this server; only bots whose access changes are written. */
  async function setBots(botIds: string[]) {
    if (!serverId || !ready) return;
    const wanted = new Set(botIds);
    const changed = bots.filter((bot) => wanted.has(bot.id) !== assigned.includes(bot.id));
    if (changed.length === 0) return;
    setSaving(true);
    setFailed(false);
    try {
      await Promise.all(
        changed.map((bot) => {
          const current = assignments.filter((entry) => entry.botId === bot.id);
          return rpc.mcp.assignments.replace({
            botId: bot.id,
            assignments: wanted.has(bot.id)
              ? [...current, { serverId, allowAllTools: true, allowedTools: [] }]
              : current.filter((entry) => entry.serverId !== serverId),
          });
        }),
      );
    } catch {
      setFailed(true);
    } finally {
      // Some bots may have changed before a failure: show what is really stored.
      await queryClient.invalidateQueries({ queryKey: assignmentsOptions.queryKey });
      setSaving(false);
    }
  }

  return {
    bots,
    assigned,
    ready,
    loading: botsQuery.isPending || assignmentsQuery.isPending,
    /** The bots or their assignments could not be read; `retry` reads both again. */
    error: botsQuery.isError || assignmentsQuery.isError,
    retry: () => {
      void botsQuery.refetch();
      void assignmentsQuery.refetch();
    },
    failed,
    setBots,
  };
}
