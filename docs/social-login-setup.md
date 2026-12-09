# Continue with Google and Apple: setup

Krypton shows **Continue with Google** and **Continue with Apple** on the website, the desktop app
and the mobile app as soon as a provider has its keys. Until then the buttons stay hidden and the
sign-in routes refuse that provider.

The keys come from the server environment (below). Set them in `.env`, restart the API, and the
buttons appear. Nothing is stored in the database, and removing a key turns that provider off at the
next start.

In the steps below, `https://krypton.example.com` stands for your public address: the value of
`BETTER_AUTH_URL`, which defaults to `WEB_ORIGIN`. Both providers need an `https` address; a plain
`http://localhost` works for Google only while you test.

## Google

Console: https://console.cloud.google.com/apis/credentials

1. **OAuth consent screen** (https://console.cloud.google.com/auth/branding): app name, support
   email, logo, home page, privacy policy and terms links on your domain, and your domain under
   authorized domains. Scopes: `openid`, `email`, `profile` only (no verification review needed for
   these). Publish the app (In production).
2. **Create credentials > OAuth client ID > Web application**:
   - Authorized JavaScript origins: `https://krypton.example.com`
   - Authorized redirect URIs: `https://krypton.example.com/api/auth/callback/google`
3. Put the **Client ID** and **Client secret** in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

The desktop and mobile apps sign in through this same web client (the system browser and the
in-app auth browser come back through the redirect above), so no iOS or Android OAuth client, no
Android SHA-1 and no URL scheme are needed for Google.

## Apple

Console: https://developer.apple.com/account/resources/identifiers/list

1. **App ID**: use the App ID of your iOS app if you build one (for example `com.example.krypton`),
   or create one for the web alone. Identifiers > the app > Capabilities > enable **Sign in with
   Apple** (as a primary App ID) > Save.
2. **Services ID** (the web client): Identifiers > + > Services IDs > for example
   `com.example.krypton.web`. Open it, tick **Sign in with Apple** > Configure:
   - Primary App ID: the App ID above
   - Domains and Subdomains: `krypton.example.com`
   - Return URLs: `https://krypton.example.com/api/auth/callback/apple`
3. **Key**: Keys > + > any name > tick **Sign in with Apple** > Configure > pick the primary App ID
   > Continue > Register > **Download** the `.p8` file (only once). Note the **Key ID**.
4. Your **Team ID** is at the top right of the developer site (Membership details).
5. Set `APPLE_CLIENT_ID` (the Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY`
   (the whole `.p8` file with the BEGIN and END lines; `\n` for line breaks is fine in a `.env`), or
   `APPLE_PRIVATE_KEY_FILE` with the path of the mounted `.p8` instead of `APPLE_PRIVATE_KEY`.

The client secret Apple requires is minted from the key automatically and renewed before it expires. Account
deletion revokes the user's Apple tokens, as App Store Review requires.

## Server environment

| Variable | Value |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Google web client ID |
| `GOOGLE_CLIENT_SECRET` | Google web client secret |
| `APPLE_CLIENT_ID` | Apple Services ID (web client ID) |
| `APPLE_TEAM_ID` | Apple Team ID |
| `APPLE_KEY_ID` | Sign in with Apple key ID |
| `APPLE_PRIVATE_KEY` | contents of the `.p8` file (`\n` for line breaks is fine) |
| `APPLE_PRIVATE_KEY_FILE` | instead of `APPLE_PRIVATE_KEY`: path of the `.p8` inside the API container |

The older names `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and `APPLE_SERVICES_ID` still
work when the new ones are unset. `APPLE_BUNDLE_ID` is no longer read.

A provider is on when every variable it needs is set; the API refuses to start with a provider
set only partly or with an unreadable Apple key. The Docker Compose files in `infra/compose` pass these variables to the API,
empty by default.

## Rules worth knowing

- **Registration**: a new Google or Apple account passes the same sign-up policy as email
  (`SIGNUPS_ENABLED`, `SIGNUP_ALLOWLIST`, throwaway domains) and needs an address the provider
  verified. While sign-ups are closed, existing users can still sign in with Google or Apple.
- **Linking**: Google or Apple joins an existing account only when both the provider and the
  account have verified that email address. For Google this automatic join also needs a Gmail
  address or a Google Workspace account, because for other domains Google checked the address only
  once, when the Google account was made. For Apple, for the same reason, it needs an iCloud
  address (icloud.com, me.com or mac.com). Otherwise the person signs in the usual way and links
  it in Settings > Account > Security, where Apple's private relay addresses can be linked
  too. The last way to sign in cannot be unlinked. SSO stays explicit: it links only from Settings,
  and only to an account with the same address.
- **Apple "Hide My Email"**: the relay address matches no existing account. While sign-ups are
  closed, such a user sees "Sign in with your usual method, then link Apple in Settings." While
  sign-ups are open, the relay address creates a new, separate account, so existing users should
  link Apple in Settings first.
- **Bad keys**: an Apple key that cannot be used (for example a damaged `.p8`) stops the API at
  start with an error naming `APPLE_PRIVATE_KEY`.
- **Mobile**: iOS shows Google only together with Apple (App Store guideline 4.8), Apple first.
  On iOS the app shows Apple's native button where available; it, Google and Android all sign in
  through the in-app auth browser with the same web client and callback.
- **Desktop**: the system browser signs in (Google refuses embedded browsers) and hands the session
  back to the app through `http://127.0.0.1`: the desktop app opens `/desktop-sign-in` on your
  server, and a one-time code, valid for one minute and bound to the app, carries the session back.
  Desktop builds that talk to a plain `http` server keep the in-app popup.
