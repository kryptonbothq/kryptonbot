// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { requireOptionalNativeModule } from "expo-modules-core";

// iOS only: absent on Android, on web, and in binaries built before the module existed.
const nativeCache = requireOptionalNativeModule<{ clear(): void }>("KryptonNetworkCache");

/** The app never reads the system HTTP cache or cookies back, so neither should outlive a session. */
export function clearNetworkCache() {
  nativeCache?.clear();
}
