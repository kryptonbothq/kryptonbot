// Modified for the Krypton fork, October 2026: Settings > Text size scales every Text and TextInput.
import { MAX_FONT_SCALE } from "@krypton/ui-tokens";
import { createContext, createElement, useContext } from "react";
import type * as ReactNative from "react-native";
import type { StyleProp, TextInputProps, TextProps, TextStyle } from "react-native";
import { useTextScale } from "../text-size";

/** From the largest standard text size up, side-by-side settings content stacks vertically. */
export function stacksAtTextScale(fontScale: number): boolean {
  return fontScale >= 1.35;
}

// React Native draws text without a fontSize at 14.
const DEFAULT_FONT_SIZE = 14;

/** Inside a Text, a nested Text without its own size inherits the (already scaled) parent's. */
const InsideText = createContext(false);

function flattenTextStyle(style: StyleProp<TextStyle>): TextStyle {
  if (!style) return {};
  if (Array.isArray(style))
    return Object.assign(
      {},
      ...style.map((item) => flattenTextStyle(item as StyleProp<TextStyle>)),
    );
  return typeof style === "object" ? (style as TextStyle) : {};
}

/**
 * Multiplies the font size and line height by the app's text size. A top-level Text without a
 * size gets the scaled default; a nested one keeps inheriting. The OS text size applies on top.
 */
export function scaleTextStyle(
  style: StyleProp<TextStyle>,
  scale: number,
  nested = false,
): StyleProp<TextStyle> {
  if (scale === 1) return style;
  const { fontSize = nested ? undefined : DEFAULT_FONT_SIZE, lineHeight } = flattenTextStyle(style);
  if (fontSize === undefined && lineHeight === undefined) return style;
  return [
    style,
    {
      ...(fontSize !== undefined && { fontSize: fontSize * scale }),
      ...(lineHeight !== undefined && { lineHeight: lineHeight * scale }),
    },
  ];
}

// Marks the capped Text. It lives on the react-native module, which outlasts a Fast Refresh of
// this file, and the global symbol registry gives the reloaded file the same key.
const CAPPED = Symbol.for("krypton.cappedText");

/**
 * Caps every Text and TextInput at `MAX_FONT_SCALE` unless it sets its own limit, and scales it by
 * Settings > Text size. React Native has no app-wide limit and React ignores defaultProps on
 * function components, so this replaces the module's `Text` and `TextInput` (configurable
 * getters) with wrapped versions. Expo compiles `import { Text } from "react-native"` to a read of
 * the module at render time, so every import in the app (chat markdown included) gets them.
 */
export function capTextScaling(reactNative: typeof ReactNative = require("react-native")) {
  const { Text, TextInput } = reactNative;
  if (CAPPED in Text) return;
  const CappedText = Object.assign(
    function CappedText(props: TextProps) {
      const scale = useTextScale();
      const nested = useContext(InsideText);
      const text = createElement(Text, {
        ...props,
        maxFontSizeMultiplier: props.maxFontSizeMultiplier ?? MAX_FONT_SCALE,
        style: scaleTextStyle(props.style, scale, nested),
      });
      return nested ? text : createElement(InsideText.Provider, { value: true }, text);
    },
    { [CAPPED]: true },
  );
  const CappedTextInput = Object.assign(function CappedTextInput(props: TextInputProps) {
    const scale = useTextScale();
    return createElement(TextInput, {
      ...props,
      maxFontSizeMultiplier: props.maxFontSizeMultiplier ?? MAX_FONT_SCALE,
      style: scaleTextStyle(props.style, scale),
    });
  }, TextInput);
  Object.defineProperty(reactNative, "Text", { value: CappedText, enumerable: true });
  Object.defineProperty(reactNative, "TextInput", { value: CappedTextInput, enumerable: true });
}
