// Krypton fork, October 2026: lazy Krypton pages, so the route hook in App.tsx stays one line.
import { lazyComponent } from "../lib/platform/preload-recovery";

export const KryptonMarketplacePage = lazyComponent(() =>
  import("./krypton-marketplace").then((module) => module.KryptonMarketplacePage),
);
