// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { modelApiKeyAdvice } from "@krypton/i18n/model-provider";
import { FieldDescription } from "@krypton/ui-web";

export function ModelApiKeyAdvice({ id, show = true }: { id: string; show?: boolean }) {
  return (
    <FieldDescription id={id} aria-live="polite" className="empty:sr-only">
      {show ? modelApiKeyAdvice() : null}
    </FieldDescription>
  );
}
