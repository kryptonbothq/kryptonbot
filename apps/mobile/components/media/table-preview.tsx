// Modified for the Krypton fork, November 2026: application identity and runtime namespace.

import { tableDocument } from "@krypton/core";
import { bestEffort } from "@krypton/logging/best-effort";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";
import { useMemo } from "react";
import { Alert, I18nManager } from "react-native";
import type { PreviewContent } from "../../lib/artifacts/artifact-preview";
import { useMobileTokens } from "../../lib/native/native";
import { SandboxedHtmlPreview } from "./sandboxed-html-preview";

export function TablePreview({ table }: { table: Extract<PreviewContent, { kind: "table" }> }) {
  const { t } = useLingui();
  const colors = useMobileTokens();
  const html = useMemo(
    () => tableDocument({ ...table, colors, rtl: I18nManager.isRTL }),
    [table, colors],
  );
  return (
    <SandboxedHtmlPreview
      html={html}
      background={colors.background}
      onMessage={(data) => {
        const value: string = JSON.parse(data);
        Alert.alert("", value, [
          { text: t`Close`, style: "cancel" },
          {
            text: t`Copy cell`,
            onPress: () => void bestEffort("Copy cell", Clipboard.setStringAsync(value)),
          },
        ]);
      }}
    />
  );
}
