import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { MAX_FONT_SCALE } from "@krypton/ui-tokens";
import type { ReactNode } from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type * as ReactNative from "react-native";
import type { TextInputProps, TextProps } from "react-native";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capTextScaling, scaleTextStyle, stacksAtTextScale } from "./text-scale";
import { setTextSize } from "../text-size";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
}));

// iOS font scales: xSmall … xxLarge, then xxxLarge and the five accessibility sizes.
describe("stacksAtTextScale", () => {
  it("keeps content side by side up to the xxLarge text size", () => {
    for (const fontScale of [0.823, 0.882, 0.941, 1, 1.118, 1.235]) {
      expect(stacksAtTextScale(fontScale)).toBe(false);
    }
  });

  it("stacks from the xxxLarge text size, where text reaches its cap, through the accessibility sizes", () => {
    expect(stacksAtTextScale(MAX_FONT_SCALE)).toBe(true);
    for (const fontScale of [1.353, 1.786, 2.143, 2.643, 3.143, 3.571]) {
      expect(stacksAtTextScale(fontScale)).toBe(true);
    }
  });
});

// A stand-in for the react-native module, which exposes its components through getters. Its
// components record the props they receive.
function fakeReactNative() {
  const seen: { type: unknown; props: Record<string, unknown> }[] = [];
  const Text = (props: TextProps) => {
    seen.push({ type: Text, props: props as Record<string, unknown> });
    return createElement("rn-text", null, props.children);
  };
  const TextInput = Object.assign(
    (props: TextInputProps) => {
      seen.push({ type: TextInput, props: props as Record<string, unknown> });
      return null;
    },
    { State: { currentlyFocusedInput: () => null } },
  );
  const reactNative = {
    get Text() {
      return Text;
    },
    get TextInput() {
      return TextInput;
    },
  } as unknown as typeof ReactNative;
  return { reactNative, Text, TextInput, seen };
}

/** Renders a wrapped component and returns what the innermost react-native component got. */
function rendered(
  { seen }: { seen: { type: unknown; props: Record<string, unknown> }[] },
  component: unknown,
  props: object,
) {
  seen.length = 0;
  renderToStaticMarkup(createElement(component as (props: object) => ReactNode, props));
  const last = seen.at(-1);
  if (!last) throw new Error("Nothing rendered");
  return last;
}

describe("capTextScaling", () => {
  afterEach(async () => {
    await setTextSize("default");
  });

  it("stops body text at 23pt", () => {
    expect(17 * MAX_FONT_SCALE).toBe(23);
  });

  it("caps every Text and TextInput unless it sets its own limit", () => {
    const fake = fakeReactNative();
    const { reactNative, Text, TextInput } = fake;
    capTextScaling(reactNative);

    const text = rendered(fake, reactNative.Text, { children: "Hello" });
    expect(text.type).toBe(Text);
    expect(text.props).toEqual({ children: "Hello", maxFontSizeMultiplier: MAX_FONT_SCALE });

    const input = rendered(fake, reactNative.TextInput, { placeholder: "Message" });
    expect(input.type).toBe(TextInput);
    expect(input.props.maxFontSizeMultiplier).toBe(MAX_FONT_SCALE);

    expect(rendered(fake, reactNative.Text, { maxFontSizeMultiplier: 1.2 }).props).toEqual({
      maxFontSizeMultiplier: 1.2,
    });
  });

  it("keeps refs and TextInput's statics, and caps only once", () => {
    const fake = fakeReactNative();
    const { reactNative, Text, TextInput } = fake;
    capTextScaling(reactNative);
    const cappedText = reactNative.Text;
    capTextScaling(reactNative);

    expect(reactNative.Text).toBe(cappedText);
    expect(rendered(fake, reactNative.Text, {}).type).toBe(Text);
    expect(reactNative.TextInput.State).toBe(TextInput.State);
    const ref = { current: null };
    expect(rendered(fake, reactNative.TextInput, { ref }).props.ref).toBe(ref);
  });

  it("caps only once when Fast Refresh runs this file again", async () => {
    const fake = fakeReactNative();
    const { reactNative, Text } = fake;
    capTextScaling(reactNative);
    const cappedText = reactNative.Text;
    vi.resetModules();
    const reloaded = await import("./text-scale");
    reloaded.capTextScaling(reactNative);

    expect(reactNative.Text).toBe(cappedText);
    expect(rendered(fake, reactNative.Text, {}).type).toBe(Text);
  });

  it("scales text and inputs by Settings > Text size, nested text inheriting", async () => {
    const fake = fakeReactNative();
    const { reactNative } = fake;
    capTextScaling(reactNative);
    await setTextSize("larger");

    const style = { fontSize: 16, lineHeight: 22 };
    expect(rendered(fake, reactNative.Text, { style }).props.style).toEqual([
      style,
      { fontSize: 20, lineHeight: 27.5 },
    ]);
    // Without a size React Native draws 14; the scaled default applies at the top level only.
    expect(rendered(fake, reactNative.Text, {}).props.style).toEqual([
      undefined,
      { fontSize: 17.5 },
    ]);
    expect(
      rendered(fake, reactNative.TextInput, { style: [{ fontSize: 15 }, null] }).props.style,
    ).toEqual([[{ fontSize: 15 }, null], { fontSize: 18.75 }]);

    fake.seen.length = 0;
    renderToStaticMarkup(
      createElement(
        reactNative.Text,
        { style: { fontSize: 16 } },
        "Plain ",
        createElement(reactNative.Text, { style: { fontWeight: "600" } }, "bold"),
        createElement(reactNative.Text, { style: { fontSize: 12 } }, "small"),
      ),
    );
    const [outer, bold, small] = fake.seen.map((entry) => entry.props.style);
    expect(outer).toEqual([{ fontSize: 16 }, { fontSize: 20 }]);
    expect(bold).toEqual({ fontWeight: "600" });
    expect(small).toEqual([{ fontSize: 12 }, { fontSize: 15 }]);

    await setTextSize("default");
    expect(rendered(fake, reactNative.Text, { style }).props.style).toBe(style);
  });
});

describe("scaleTextStyle", () => {
  it("leaves styles alone at Default and when nested text sets no size", () => {
    const style = { fontSize: 13 };
    expect(scaleTextStyle(style, 1)).toBe(style);
    expect(scaleTextStyle({ color: "red" }, 1.25, true)).toEqual({ color: "red" });
    expect(scaleTextStyle(undefined, 0.9)).toEqual([undefined, { fontSize: 12.6 }]);
    expect(scaleTextStyle([{ fontSize: 10 }, false, { fontSize: 20 }], 0.9)).toEqual([
      [{ fontSize: 10 }, false, { fontSize: 20 }],
      { fontSize: 18 },
    ]);
  });
});
// React Native's real entry module, with its components stubbed to show the limit they receive.
function reactNativeEntry() {
  const entry = createRequire(import.meta.url).resolve("react-native");
  // The entry is Flow; dropping its one type-only import leaves syntax TypeScript can strip.
  const source = readFileSync(entry, "utf8").replace(/^import typeof .*$/m, "");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const native =
    (tag: string) =>
    ({
      children,
      maxFontSizeMultiplier,
    }: {
      children?: ReactNode;
      maxFontSizeMultiplier?: number;
    }) =>
      createElement(tag, { "data-max-font-size-multiplier": maxFontSizeMultiplier }, children);
  const components: Record<string, unknown> = {
    "./Libraries/Text/Text": native("rn-text"),
    "./Libraries/Components/TextInput/TextInput": native("rn-text-input"),
  };
  const module = { exports: {} as typeof ReactNative };
  const require = (path: string) => ({ default: components[path] });
  new Function("module", "exports", "require", "__DEV__", outputText)(
    module,
    module.exports,
    require,
    false,
  );
  return module.exports;
}

describe("capTextScaling on React Native's own module", () => {
  it("replaces Text and TextInput, which the module exposes as configurable getters", () => {
    const reactNative = reactNativeEntry();
    for (const name of ["Text", "TextInput"]) {
      const descriptor = Object.getOwnPropertyDescriptor(reactNative, name);
      expect(typeof descriptor?.get).toBe("function");
      expect(descriptor?.configurable).toBe(true);
    }

    capTextScaling(reactNative);

    // A component imported from react-native reads it from the module when it renders.
    const text = renderToStaticMarkup(createElement(reactNative.Text, null, "Hello"));
    expect(text).toBe(`<rn-text data-max-font-size-multiplier="${MAX_FONT_SCALE}">Hello</rn-text>`);
    const input = renderToStaticMarkup(createElement(reactNative.TextInput));
    expect(input).toContain(`data-max-font-size-multiplier="${MAX_FONT_SCALE}"`);
    const own = renderToStaticMarkup(
      createElement(reactNative.Text, { maxFontSizeMultiplier: 1.2 }, "Title"),
    );
    expect(own).toContain('data-max-font-size-multiplier="1.2"');
  });
});
