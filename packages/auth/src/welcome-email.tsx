/** @jsxRuntime automatic */
// Modified for the Krypton fork, October 2026: application identity; Krypton support link and sign-off.
import type { TransactionalEmail } from "@krypton/adapter-kit";
import { ANDROID_PLAY_URL, IOS_APP_STORE_URL } from "@krypton/contracts";
import { Link, Text } from "react-email";
import { emailText, greeting, linkStyle, message, withNodes } from "./email.js";
import { emailCopy } from "./email-copy/deployment-copy.js";

const APPS: Readonly<Record<string, string>> = {
  iPhone: IOS_APP_STORE_URL,
  Android: ANDROID_PLAY_URL,
  Mac: "https://krypton.bot/download/#desktop",
  Windows: "https://krypton.bot/download/#desktop",
  Linux: "https://krypton.bot/download/#desktop",
};

const stepStyle = { margin: "20px 0 4px" };

export function welcomeEmail(
  user: { email: string; name: string },
  unsubscribeUrl: string,
  locale = "en",
): Promise<TransactionalEmail> {
  const say = emailText(locale);
  const copy = emailCopy("welcome", locale);
  return message(
    user.email,
    locale,
    copy("subject"),
    <>
      <Text>{greeting(say, user.name)}</Text>
      <Text>{copy("intro")}</Text>
      <Text style={stepStyle}>
        <strong>1. {copy("appsTitle")}</strong>
      </Text>
      <Text style={{ marginTop: 0 }}>
        {withNodes(copy("apps"), {
          // The language's own list ("A, B, and C", "A, B y C"), with each app a link.
          platforms: new Intl.ListFormat(locale, { type: "conjunction" })
            .formatToParts(Object.keys(APPS))
            .map((part, index) =>
              part.type === "element" ? (
                <Link key={part.value} href={APPS[part.value]} style={linkStyle}>
                  {part.value}
                </Link>
              ) : (
                <span key={`${index}${part.value}`}>{part.value}</span>
              ),
            ),
        })}
      </Text>
      <Text style={stepStyle}>
        <strong>2. {copy("communityTitle")}</strong>
      </Text>
      <Text style={{ marginTop: 0 }}>
        {withNodes(copy("community"), {
          discord: (
            <Link href="https://discord.gg/x455QKke2M" style={linkStyle}>
              Discord
            </Link>
          ),
        })}
      </Text>
      <Text style={stepStyle}>
        <strong>3. {copy("starTitle")}</strong>
      </Text>
      <Text style={{ marginTop: 0 }}>
        {withNodes(copy("star"), {
          star: (
            <Link href="https://github.com/kryptonbothq/kryptonbot" style={linkStyle}>
              {copy("starLink")}
            </Link>
          ),
        })}
      </Text>
      <Text>
        {/* Krypton fork: English only (no copy-file entries for this wording). */}
        Questions or ideas?{" "}
        <Link href="https://krypton.bot/support/" style={linkStyle}>
          Krypton support
        </Link>{" "}
        is here to help.
      </Text>
      <Text style={{ marginTop: "28px" }}>The Krypton team</Text>
    </>,
    unsubscribeUrl,
    // Krypton fork: no hero image until a Krypton-branded welcome.jpg exists; message() falls back
    // to the text "Krypton" heading.
  );
}
