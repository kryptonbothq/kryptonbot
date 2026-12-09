// Krypton fork, October 2026: the sign-in method this device used last.
import * as SecureStore from "expo-secure-store";

/** "code" or "password"; no account data, so the choice reveals nothing about any address. */
export const SIGN_IN_METHOD_KEY = "krypton.sign-in-method";

export type SignInMethod = "code" | "password";

/** The emailed code unless this device last signed in with a password. */
export async function loadSignInMethod(): Promise<SignInMethod> {
  try {
    return (await SecureStore.getItemAsync(SIGN_IN_METHOD_KEY)) === "password"
      ? "password"
      : "code";
  } catch {
    return "code";
  }
}

export function saveSignInMethod(method: SignInMethod) {
  void SecureStore.setItemAsync(SIGN_IN_METHOD_KEY, method).catch(() => undefined);
}
