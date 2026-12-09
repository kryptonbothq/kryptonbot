// Krypton fork, October 2026: the animated Krypton mark (apps/web KryptonMark), for the sign-in and
// loading screens. The diamond is SVG; the eyes are views so Reanimated can move them: they drop in
// once, then look left and right and blink, like the web mark. Reduced motion shows it still.
import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

export const KRYPTON_BRAND = "#c6f432";
const EYE = "#0a0c08";
const LOOK_MS = 5_000;
const BLINK_MS = 3_400;

export function KryptonMark({ size = 72 }: { size?: number }) {
  const reduced = useReducedMotion();
  const unit = size / 40;
  const entry = useSharedValue(reduced ? 1 : 0);
  const look = useSharedValue(0);
  const blink = useSharedValue(1);

  useEffect(() => {
    if (reduced) return;
    entry.value = withSpring(1, { duration: 900, dampingRatio: 0.55 });
    // The web keyframes: hold, look left, look right, back (krypton-look over 5 s).
    const step = (to: number, ms: number) =>
      withTiming(to * unit, { duration: ms, easing: Easing.inOut(Easing.ease) });
    look.value = withDelay(
      900,
      withRepeat(
        withSequence(
          withTiming(0, { duration: LOOK_MS * 0.18 }),
          step(-2.2, LOOK_MS * 0.06),
          withTiming(-2.2 * unit, { duration: LOOK_MS * 0.18 }),
          step(2.2, LOOK_MS * 0.06),
          withTiming(2.2 * unit, { duration: LOOK_MS * 0.18 }),
          step(0, LOOK_MS * 0.06),
          withTiming(0, { duration: LOOK_MS * 0.28 }),
        ),
        -1,
      ),
    );
    // Two quick blinks near the end of every 3.4 s (krypton-blink).
    const close = withTiming(0.08, { duration: BLINK_MS * 0.03 });
    const open = withTiming(1, { duration: BLINK_MS * 0.03 });
    blink.value = withRepeat(
      withSequence(
        withTiming(1, { duration: BLINK_MS * 0.84 }),
        close,
        open,
        withTiming(1, { duration: BLINK_MS * 0.01 }),
        close,
        open,
      ),
      -1,
    );
  }, [reduced, unit, entry, look, blink]);

  const markStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, entry.value * 1.6),
    transform: [{ rotate: `${(1 - entry.value) * -320}deg` }, { scale: 0.2 + entry.value * 0.8 }],
  }));
  const eyesStyle = useAnimatedStyle(() => ({ transform: [{ translateX: look.value }] }));
  const eyeStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: blink.value }] }));
  const eye = (x: number) => ({
    position: "absolute" as const,
    left: x * unit,
    top: 17 * unit,
    width: 4 * unit,
    height: 6 * unit,
    borderRadius: unit,
    backgroundColor: EYE,
  });

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignSelf: "center" }}
    >
      <Animated.View style={[{ width: size, height: size }, markStyle]}>
        <Svg width={size} height={size} viewBox="0 0 40 40">
          <Path d="M20 1 39 20 20 39 1 20Z" fill={KRYPTON_BRAND} />
          <Path d="M20 1 39 20H1Z" fill="#fff" opacity={0.28} />
          <Path d="M20 20h19L20 39Z" fill="#000" opacity={0.18} />
        </Svg>
        <Animated.View style={[{ position: "absolute", width: size, height: size }, eyesStyle]}>
          <Animated.View style={[eye(12.5), eyeStyle]} />
          <Animated.View style={[eye(23.5), eyeStyle]} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}
