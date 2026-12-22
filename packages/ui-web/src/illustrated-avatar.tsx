// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { illustratedAvatar } from "@krypton/core/illustrated-avatar";
import type { BotAvatarProps } from "./bot-avatar.js";

export default function IllustratedAvatar({
  avatarSet,
  color,
  identity = "",
  size = 36,
  animate,
}: BotAvatarProps & { animate: boolean }) {
  const svg = illustratedAvatar(avatarSet, color, identity, animate);
  return svg ? (
    <img alt="" width={size} height={size} src={`data:image/svg+xml,${encodeURIComponent(svg)}`} />
  ) : null;
}
