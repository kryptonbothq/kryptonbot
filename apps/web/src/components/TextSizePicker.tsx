// Krypton fork, October 2026: Settings > Account > Preferences > Text size.
import { ToggleGroup, ToggleGroupItem } from "@krypton/ui-web";
import { useLingui } from "@lingui/react/macro";
import type { TextSize } from "../lib/ui-text-size";

export function TextSizePicker({
  labelId,
  value,
  onChange,
}: {
  labelId?: string;
  value: TextSize;
  onChange: (next: TextSize) => void;
}) {
  const { t } = useLingui();
  const options: { value: TextSize; label: string }[] = [
    { value: "small", label: t`Small` },
    { value: "default", label: t`Default` },
    { value: "large", label: t`Large` },
    { value: "larger", label: t`Larger` },
  ];

  return (
    <ToggleGroup
      aria-labelledby={labelId}
      aria-label={labelId ? undefined : t`Text size`}
      data-testid="ui-text-size-select"
      value={[value]}
      onValueChange={([next]) => {
        if (next) onChange(next as TextSize);
      }}
      spacing={1}
      className="grid min-w-0 grid-cols-4 rounded-lg bg-muted p-1"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          data-testid={`ui-text-size-${option.value}`}
          className="text-body-sm aria-pressed:bg-background aria-pressed:shadow-sm"
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
