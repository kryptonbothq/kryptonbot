// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { bestEffort } from "@krypton/logging/best-effort";

/** Where this Android build came from, or null when the installer is unknown. */
export async function androidInstallSource(): Promise<"play" | "apk" | null> {
  const { requireOptionalNativeModule } = await import("expo-modules-core");
  const native = requireOptionalNativeModule<{
    getInstallSource(): Promise<"play" | "apk" | null>;
  }>("KryptonInstallSource");
  return (await bestEffort("read Android install source", native?.getInstallSource())) ?? null;
}
