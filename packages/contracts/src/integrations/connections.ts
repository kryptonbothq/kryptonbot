// Modified for the Krypton fork, October 2026: per-bot bundled skill catalog and the Memories page; subscription usage; usage logs; connection pins; mobile integration returns.
import * as z from "zod";
import { Id } from "../ids.js";

export const ConnectionSchema = z.object({
  id: Id,
  connectorId: z.string(),
  provider: z.string(),
  displayName: z.string(),
  status: z.enum(["pending", "connected", "revoked", "error"]),
  capabilities: z.array(z.string()),
  createdAt: z.string(),
  organization: z.boolean().optional(),
  manageable: z.boolean().optional(),
  /** Also a chat app people can use on this deployment, even when its catalog is unavailable. */
  chatApp: z.boolean().optional(),
});
export type Connection = z.infer<typeof ConnectionSchema>;

export const ConnectionCatalogItemSchema = z.object({
  connectorId: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().optional(),
  logo: z.string().nullable(),
  connected: z.boolean(),
  noAuth: z.boolean(),
  /** Also a chat app people can message their bots from on this deployment. */
  chatApp: z.boolean().optional(),
});
export type ConnectionCatalogItem = z.infer<typeof ConnectionCatalogItemSchema>;

export const IntegrationCatalogSurfaceSchema = z.object({
  kind: z.enum(["mcp", "openapi", "graphql", "cli"]),
  slug: z.string(),
  source: z.string().nullable(),
  auth: z
    .object({
      /** OAuth is a remote MCP server's own browser sign-in. */
      type: z.enum(["none", "bearer", "header", "oauth"]),
      headerName: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
});
export type IntegrationCatalogSurface = z.infer<typeof IntegrationCatalogSurfaceSchema>;

/** The shortest query clients send to the public integration catalog. */
export const CATALOG_SEARCH_QUERY_MIN_LENGTH = 2;
/** The longest query the integration catalog search accepts. */
export const CATALOG_SEARCH_QUERY_MAX_LENGTH = 253;

export const IntegrationCatalogResultSchema = z.object({
  domain: z.string(),
  name: z.string(),
  description: z.string(),
  pageUrl: z.string().nullable(),
  surfaces: z.array(IntegrationCatalogSurfaceSchema),
});
export type IntegrationCatalogResult = z.infer<typeof IntegrationCatalogResultSchema>;

/** Krypton fork, 2026-11-03: a connector signed in more than once marks each account in its description. */
export const MCP_ACCOUNT_PREFIX = "Account: ";
export const McpAccountLabelSchema = z.string().trim().min(1).max(60);
/** The account name a server row carries, or null for a row that is not a labelled account. */
export function mcpAccountLabel(description: string | null | undefined): string | null {
  return description?.startsWith(MCP_ACCOUNT_PREFIX)
    ? description.slice(MCP_ACCOUNT_PREFIX.length) || null
    : null;
}

export const CONNECTION_LABEL_MAX_LENGTH = 80;

/** A connection's name as a person types it: trimmed, never blank, short enough to show. */
export const ConnectionLabelSchema = z.string().trim().min(1).max(CONNECTION_LABEL_MAX_LENGTH);
