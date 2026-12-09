// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { BotAvatar } from "@krypton/ui-web";

export function LandingBotAvatar({
  color,
  size = 38,
  className,
}: {
  color: string;
  size?: number;
  className?: string;
}) {
  return <BotAvatar color={color} size={size} className={className} />;
}
