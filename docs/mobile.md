<!-- Krypton fork, October 2026: building and installing the self-host mobile app. -->
# Mobile app (self-host)

The `apps/mobile` app (Expo, React Native) is the same Krypton Bot app for iPhone and Android.
Built from this repository it is the **self-host app**: the sign-in screen has a server field, so
you point it at your own Krypton server, and it shows no plans, prices or upgrade prompts. The
only link to Krypton Cloud is "Get the cloud version" in Settings, Account.

The Krypton Bot app in the App Store and Google Play is the Krypton Cloud app. It connects to
`https://krypton.bot` only, and its store pipeline lives in the private cloud repository. To use
your own server on a phone, build the app yourself as below.

## What you need

- Node.js 24.15 or newer and pnpm (see the root `package.json`), then `pnpm install` at the root.
- **Android:** Android Studio with the Android SDK and a JDK 17, or an EAS account.
- **iPhone:** a Mac with Xcode and an Apple Developer account, or an EAS account. Apple only lets
  you install your own builds on your own devices through your developer account.
- A running Krypton server ([self-hosting guide](./self-host.md)) that your phone can reach. Public
  servers must use `https://`; plain `http://` only works for addresses on your local network.

## 1. Use your own app identifiers

`bot.krypton.app` belongs to the official app. A build you install next to it, or sign with your
own Apple team, needs its own identifiers. In `apps/mobile/app.json` change:

- `expo.ios.bundleIdentifier` and `expo.android.package`, for example `com.example.krypton`;
- `expo.name` if you want a different name on the home screen;
- `expo.scheme` only if another app on the device already uses `krypton`.

## 2. Build and install

`EXPO_PUBLIC_API_URL` sets the server the app opens with (default `http://127.0.0.1:3100`); people
can still change it on the sign-in screen.

**Android APK on your computer**

```sh
cd apps/mobile
EXPO_PUBLIC_API_URL=https://krypton.example.com npx expo prebuild --platform android --no-install
cd android
./gradlew app:assembleRelease
```

The APK is in `android/app/build/outputs/apk/release/`. Without your own signing config Gradle
signs it with the debug key, which is fine for sideloading: copy it to the phone, or run
`adb install -r app-release.apk`. On Windows, build from a short folder such as `C:\kb`: the native
build fails on long paths.

**Android or iPhone with EAS**

```sh
cd apps/mobile
npx eas-cli login
npx eas-cli init                 # creates your Expo project and prints its ID
export EAS_PROJECT_ID=<that id> EXPO_OWNER=<your Expo account>
npx eas-cli build --platform android --profile android-apk
npx eas-cli build --platform ios --profile preview
```

`app.config.ts` reads `EAS_PROJECT_ID` and `EXPO_OWNER` from the environment, so nothing about
your Expo account goes into Git. The `preview` iOS build installs on devices registered to your
Apple team (`npx eas-cli device:create`).

**iPhone with Xcode**

```sh
cd apps/mobile
EXPO_PUBLIC_API_URL=https://krypton.example.com npx expo prebuild --platform ios
open ios/*.xcworkspace
```

Pick your team under Signing & Capabilities, choose your iPhone and press Run.

## 3. Point the app at your server

1. Open the app. On the sign-in screen tap **Use a custom server** at the bottom.
2. Enter your server's address, for example `https://krypton.example.com`, and tap **Save**. The
   app checks the server before it saves it.
3. Sign in or sign up with an account on that server. Whether sign-up is open is your server's
   `SIGNUPS_ENABLED` and `SIGNUP_ALLOWLIST` settings; when it is closed the app says so.

**Use default server** on the same screen goes back to the address the app was built with.

## 4. Push notifications with your own keys

Push goes through Expo's push service: the app registers an Expo push token with your server, and
the API and worker send to `https://exp.host`. The server side needs nothing else unless you turn
on Expo's push security, then set `EXPO_ACCESS_TOKEN` (below). To make it work:

1. **Expo project.** Build with your own `EAS_PROJECT_ID` (step 2). Push tokens belong to that
   project, so the app gets none without it.
2. **Android (Firebase Cloud Messaging).**
   1. In the [Firebase console](https://console.firebase.google.com/) create a project, add an
      Android app with your package name and download `google-services.json`.
   2. Build with `GOOGLE_SERVICES_JSON=/path/to/google-services.json` (for EAS, add it as a file
      environment variable named `GOOGLE_SERVICES_JSON`). Keep the file out of Git.
   3. In Firebase, **Project settings**, **Service accounts**, generate a private key (the FCM v1
      service account JSON), and upload it to your Expo project:
      `npx eas-cli credentials -p android`, then **Google Service Account**, **FCM V1**.
3. **iPhone (APNs).** In [Apple Developer](https://developer.apple.com/account/resources/authkeys/list)
   create a key with **Apple Push Notifications service (APNs)** enabled, download the `.p8`, and add
   it to your Expo project with `npx eas-cli credentials -p ios` (**Push Notifications**). EAS can
   also create it for you during the first iOS build.
4. **Server (optional).** If you enable **Enhanced security for push notifications** in your Expo
   project, create an access token at [expo.dev](https://expo.dev/settings/access-tokens) and set
   `EXPO_ACCESS_TOKEN` in the server's `.env`. Compose passes it to the API and the worker.

Test it: sign in on the phone, allow notifications, then send a bot a message from the web app and
lock the phone. The worker log shows Expo's ticket for each send.

## Troubleshooting

- **"Public servers need https://"**: the app only allows `http://` for local addresses.
- **Sign-in works, no notifications:** the build had no `EAS_PROJECT_ID`, Android had no
  `google-services.json`, or the FCM v1 key or APNs key is missing from the Expo project.
- **Android emulator and a server on your computer:** run `adb reverse tcp:3100 tcp:3100` and use
  `http://127.0.0.1:3100`; release builds cannot reach `10.0.2.2`.
