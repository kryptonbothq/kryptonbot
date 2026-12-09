// Added for the Krypton fork, November 2026: the free edition's Krypton Cloud upsell cards on mobile
// Integrations (owner 2026-11-01). Display only, like the web cards: icon, name, text, Popular badge
// and a "Cloud version" button that opens Krypton Cloud sign-up on the MCP plan. No connect code.
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@krypton/contracts";
import {
  isCatalogPopular,
  type KryptonPremiumApp,
  premiumCatalogApps,
} from "@krypton/core/krypton-catalog-source";
import { useMemo, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { currentApiBase } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import { native, useThemedStyles } from "../lib/native/native";
import { ConnectorIcon } from "./integrations/connector-icon";
import { NativeActionButton } from "./native/native-action-button";

export const CLOUD_UPGRADE_URL = "https://krypton.bot/sign-up?plan=mcp";
/** Cards per section before "Show more". */
export const PREMIUM_PREVIEW = 6;

/** Icons are bundled with the server's web app; a missing one falls back to the initial. */
function iconUri(app: Pick<KryptonPremiumApp, "icon">): string | null {
  if (!app.icon) return null;
  try {
    return `${new URL(currentApiBase()).origin}/catalog-icons/${app.icon}`;
  } catch {
    return null;
  }
}

export function PremiumAppsSection({
  plugins,
  managedApps,
  query,
  category,
  columns,
  logoSize = 32,
}: {
  plugins: readonly PluginMarketplaceEntry[];
  managedApps: readonly ConnectionCatalogItem[];
  query: string;
  category: string;
  columns: 1 | 2;
  logoSize?: number;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const [count, setCount] = useState(PREMIUM_PREVIEW);
  const filtering = Boolean(query.trim() || category);
  const apps = useMemo(
    () => premiumCatalogApps({ plugins, managedApps, query, category: category || null }),
    [plugins, managedApps, query, category],
  );
  if (!apps.length) return null;
  const shown = filtering ? apps : apps.slice(0, count);
  return (
    <View testID="krypton-premium-section" style={styles.stack}>
      <View>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {t("Krypton Cloud apps")}
        </Text>
        <Text style={styles.secondary}>
          {t("One-click apps with the MCP plan on Krypton Cloud.")}
        </Text>
      </View>
      <View style={columns === 2 ? styles.grid : styles.stack}>
        {shown.map((app) => (
          <Pressable
            key={app.id}
            testID={`premium-app-${app.id}`}
            accessibilityRole="link"
            accessibilityLabel={`${app.name}, ${t("Cloud version")}`}
            onPress={() => void Linking.openURL(CLOUD_UPGRADE_URL)}
            style={({ pressed }) => [
              styles.row,
              columns === 2 ? styles.cell : null,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.dim}>
              <ConnectorIcon logo={iconUri(app)} name={app.name} size={logoSize} />
            </View>
            <View style={styles.grow}>
              <View style={styles.nameLine}>
                <Text numberOfLines={1} style={[styles.title, styles.shrink]}>
                  {app.name}
                </Text>
                {isCatalogPopular(app.id) ? <Text style={styles.badge}>{t("Popular")}</Text> : null}
              </View>
              <Text numberOfLines={1} style={styles.secondary}>
                {app.description}
              </Text>
            </View>
            <Text style={styles.link}>{t("Cloud version")}</Text>
          </Pressable>
        ))}
      </View>
      {!filtering && count < apps.length ? (
        <NativeActionButton
          label={t("Show more")}
          onPress={() => setCount((value) => value + PREMIUM_PREVIEW * 2)}
          prominence="secondary"
        />
      ) : null}
    </View>
  );
}

const createStyles = () => ({
  stack: { gap: 8, marginTop: 10 },
  grid: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8 },
  cell: { flexGrow: 1, flexBasis: "47%" as const, maxWidth: "49%" as const },
  row: {
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: native.fill,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 10,
  },
  dim: { opacity: 0.7 },
  grow: { flex: 1, gap: 3, minWidth: 0 },
  shrink: { flexShrink: 1 },
  nameLine: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
  title: { color: native.label, fontSize: 15, fontWeight: "600" as const },
  secondary: { color: native.secondaryLabel, fontSize: 13 },
  sectionTitle: { color: native.label, fontSize: 16, fontWeight: "600" as const },
  badge: {
    color: native.secondaryLabel,
    backgroundColor: native.fillPressed,
    fontSize: 11,
    fontWeight: "600" as const,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden" as const,
  },
  pressed: { backgroundColor: native.fillPressed },
  link: { color: native.label, fontSize: 14, fontWeight: "600" as const },
});
