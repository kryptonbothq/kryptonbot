// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import ExpoModulesCore

public class KryptonNetworkCacheModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KryptonNetworkCache")

    OnCreate {
      // Cookie deletions can be lost if the app is killed before they reach disk, so repeat
      // them on every launch; the app never uses cookies.
      clearCookies()
      // Builds before no-store replies left account and chat responses in the system cache.
      let key = "krypton.networkCacheCleared"
      if !UserDefaults.standard.bool(forKey: key) {
        URLCache.shared.removeAllCachedResponses()
        UserDefaults.standard.set(true, forKey: key)
      }
    }

    Function("clear") {
      URLCache.shared.removeAllCachedResponses()
      clearCookies()
    }
  }

  // The app authenticates with its stored token and never needs these back.
  private func clearCookies() {
    let storage = HTTPCookieStorage.shared
    storage.cookies?.forEach(storage.deleteCookie)
  }
}
