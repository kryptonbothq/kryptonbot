// Modified for the Krypton fork, October 2026: the animated Krypton mark, matching the boot splash.
import { useLingui } from "@lingui/react/macro";
import { useBootSplashHold } from "../lib/boot-splash";
import { KryptonMark } from "./KryptonMark";

/**
 * A whole-page wait: the animated mark, centered, at the boot splash's size so the
 * two hand off without a jump. It fades in late, so a quick load paints nothing in
 * between; while the app boots the inline boot splash stays above it instead.
 */
export function PageLoading(props: React.ComponentPropsWithoutRef<"div">) {
  const { t } = useLingui();
  useBootSplashHold();
  return (
    <div
      className="grid h-full place-items-center bg-background"
      role="status"
      aria-busy="true"
      aria-label={t`Loading…`}
      {...props}
    >
      <span className="animate-in fade-in-0 fill-mode-both delay-500 duration-300 motion-reduce:animate-none">
        <KryptonMark className="size-12" />
      </span>
    </div>
  );
}
