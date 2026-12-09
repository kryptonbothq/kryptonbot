// Added for the Krypton fork, November 2026 (owner 2026-10-29): in-app account deletion (a store requirement),
// the same three steps as the web: what gets deleted, a 6-digit code emailed to the account, then
// typing DELETE. The server enforces the code and the word; the final screen signs out.
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { currentApiBase } from "../lib/api/api";
import {
  DELETION_REASON_MAX,
  DeletionStepError,
  deleteAccountWithCode,
  sendDeletionCode,
  verifyDeletionCode,
} from "../lib/auth/api-auth";
import { mobileTokens } from "../lib/appearance/appearance";
import { useI18n } from "../lib/i18n/i18n";
import { native, useThemedStyles } from "../lib/native/native";
import { forgetSignedIn } from "../lib/auth/returning-user";

export const DELETE_WORD = "DELETE";
/** Quick picks for the optional reason; the server accepts the same values. */
const DELETION_REASONS = [
  "missing_features",
  "switched_service",
  "unused",
  "too_complex",
  "low_quality",
  "other",
] as const;
type DeletionReason = (typeof DELETION_REASONS)[number];
const RESEND_SECONDS = 60;
type Step = "review" | "code" | "confirm" | "deleting" | "done";

export function KryptonDeleteAccountModal({
  email,
  onClose,
  onSignedOut,
}: {
  email?: string | null;
  onClose: () => void;
  /** Runs from the final screen; the session is already gone. */
  onSignedOut: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>("review");
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [token, setToken] = useState("");
  const [reasonCode, setReasonCode] = useState<DeletionReason | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (step !== "code" || now >= resendAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step, now, resendAt]);

  // `deleting`: the failure came from the delete itself, not from sending or checking the code.
  function message(cause: unknown, deleting = false): string {
    const failure = cause instanceof DeletionStepError ? cause : null;
    switch (failure?.code) {
      case "INVALID_OTP":
        return t("That code is not right. Check the email and try again.");
      case "OTP_EXPIRED":
        return t("This code expired or was already used. Send a new code.");
      case "TOO_MANY_ATTEMPTS":
        return t("Too many wrong codes. Try again in 15 minutes.");
      case "RESEND_TOO_SOON":
        return t("A code was just sent. Wait a minute before asking for another.");
      case "REAUTHENTICATION_REQUIRED":
        return t("Your code is no longer valid. Send a new code.");
      case "EMAIL_CODE_UNAVAILABLE":
        return t("This server cannot send email codes, so the account cannot be deleted here.");
      default:
        return deleting
          ? t("Could not delete your account. Try again in a minute.")
          : t("Something went wrong. Check your connection and try again.");
    }
  }

  async function run(
    work: () => Promise<void>,
    onError?: (cause: unknown) => void,
    deleting = false,
  ) {
    setPending(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      if (!mounted.current) return;
      setError(message(cause, deleting));
      onError?.(cause);
    } finally {
      if (mounted.current) setPending(false);
    }
  }

  const send = () =>
    run(
      async () => {
        await sendDeletionCode();
        setCode("");
        setResendAt(Date.now() + RESEND_SECONDS * 1000);
        setNow(Date.now());
        setStep("code");
      },
      (cause) => {
        // A code from a moment ago is still good: let them type it.
        if (cause instanceof DeletionStepError && cause.code === "RESEND_TOO_SOON") setStep("code");
      },
    );
  const verify = (value: string) =>
    run(
      async () => {
        setToken(await verifyDeletionCode(value));
        setStep("confirm");
      },
      () => setCode(""),
    );
  const remove = () => {
    setStep("deleting");
    return run(
      async () => {
        await deleteAccountWithCode(token, { code: reasonCode, text: reason });
        // Nothing left to sign in to: the next launch offers sign up again.
        await forgetSignedIn();
        setStep("done");
      },
      // The token is used up whatever happened, so a retry starts from a new code.
      () => {
        setToken("");
        setWord("");
        setCode("");
        setStep("code");
      },
      true,
    );
  };

  const busy = step === "deleting" || step === "done";
  const close = () => {
    if (!busy && !pending) onClose();
  };
  const stepNumber = step === "review" ? 1 : step === "code" ? 2 : 3;
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const items = [
    t("All your bots and their settings"),
    t("Every chat and message"),
    t("Files, uploads and generated documents"),
    t("Memories your bots kept about you"),
    t("Computers wiped and released"),
    t("Connected apps, disconnected and access revoked"),
    t("Workspaces you share stay with their other members; your own bots in them are deleted"),
  ];
  const reasons: Record<DeletionReason, string> = {
    missing_features: t("It's missing features I need"),
    switched_service: t("I switched to another service"),
    unused: t("I don't use it enough"),
    too_complex: t("It's too complicated"),
    low_quality: t("The quality wasn't good enough"),
    other: t("Something else"),
  };

  return (
    <Modal
      transparent={Platform.OS !== "ios"}
      animationType={Platform.OS === "ios" ? "slide" : "fade"}
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "overFullScreen"}
      // A swipe goes through close(), so it is off while a deletion is in flight.
      allowSwipeDismissal={!(busy || pending)}
      onRequestClose={close}
    >
      <View style={Platform.OS === "ios" ? styles.sheet : styles.overlay}>
        {Platform.OS !== "ios" ? (
          <Pressable
            accessibilityLabel={t("Cancel")}
            style={StyleSheet.absoluteFill}
            onPress={close}
          />
        ) : null}
        <ScrollView
          // The sheet sits below the window top, so the scroll view measures the keyboard itself.
          automaticallyAdjustKeyboardInsets
          bounces={false}
          // Page sheets keep their actions clear of the home indicator.
          contentContainerStyle={
            Platform.OS === "ios"
              ? [styles.dialog, { paddingBottom: 20 + insets.bottom }]
              : styles.dialog
          }
          keyboardShouldPersistTaps="handled"
          style={Platform.OS === "ios" ? styles.sheetScroll : styles.scroll}
          testID="delete-account-modal"
        >
          {busy ? null : (
            <Text style={styles.step}>{t("Step {stepNumber} of 3", { stepNumber })}</Text>
          )}
          {step === "review" ? (
            <>
              <Text accessibilityRole="header" style={styles.title}>
                {t("Delete your Krypton account?")}
              </Text>
              <Text style={styles.body}>
                {t("This can’t be undone. Here is everything that goes with it:")}
              </Text>
              <View style={styles.list}>
                {items.map((item) => (
                  <Text key={item} style={styles.item}>
                    {`•  ${item}`}
                  </Text>
                ))}
              </View>
              <Text style={styles.hint}>
                {t("Want a copy first? Export your data from Krypton on the web before you go.")}
              </Text>
              <Pressable
                accessibilityRole="link"
                onPress={() =>
                  void Linking.openURL(`${currentApiBase()}/app?settings=data`).catch(() =>
                    setError(t("Something went wrong. Check your connection and try again.")),
                  )
                }
                style={styles.exportLink}
                testID="delete-account-export"
              >
                <Text style={styles.exportText}>{t("Export my data")}</Text>
              </Pressable>
              <Text accessibilityRole="header" style={styles.reasonTitle}>
                {t("Why are you leaving? (optional)")}
              </Text>
              <View style={styles.chips}>
                {DELETION_REASONS.map((id) => (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: reasonCode === id }}
                    onPress={() => setReasonCode(reasonCode === id ? null : id)}
                    style={[styles.chip, reasonCode === id && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, reasonCode === id && styles.chipTextOn]}>
                      {reasons[id]}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                accessibilityLabel={t("Anything we could do better?")}
                maxLength={DELETION_REASON_MAX}
                multiline
                onChangeText={setReason}
                placeholder={t("Anything we could do better?")}
                placeholderTextColor={native.tertiaryLabel}
                style={[styles.input, styles.reasonInput]}
                value={reason}
              />
              <ErrorLine error={error} styles={styles} />
              <Actions
                styles={styles}
                cancel={t("Cancel")}
                confirm={t("Continue")}
                pending={pending}
                onCancel={close}
                onConfirm={() => void send()}
              />
            </>
          ) : null}
          {step === "code" ? (
            <>
              <Text accessibilityRole="header" style={styles.title}>
                {t("Check your email")}
              </Text>
              <Text style={styles.body}>
                {email
                  ? t("We sent a 6-digit code to {email}. It expires in 10 minutes.", { email })
                  : t("We sent a 6-digit code to your account email. It expires in 10 minutes.")}
              </Text>
              <TextInput
                accessibilityLabel={t("Deletion code")}
                autoFocus
                editable={!pending}
                keyboardType="number-pad"
                maxLength={6}
                onChangeText={(value) => {
                  const digits = value.replace(/\D/g, "").slice(0, 6);
                  setCode(digits);
                  setError(null);
                  if (digits.length === 6) void verify(digits);
                }}
                placeholder="000000"
                placeholderTextColor={native.tertiaryLabel}
                style={[styles.input, styles.codeInput]}
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                value={code}
              />
              <ErrorLine error={error} styles={styles} />
              <Pressable
                accessibilityRole="button"
                disabled={pending || resendIn > 0}
                onPress={() =>
                  void run(async () => {
                    await sendDeletionCode();
                    setResendAt(Date.now() + RESEND_SECONDS * 1000);
                    setNow(Date.now());
                  })
                }
                style={styles.link}
              >
                <Text style={[styles.linkText, (pending || resendIn > 0) && styles.disabled]}>
                  {resendIn > 0
                    ? t("Resend code in {seconds}s", { seconds: resendIn })
                    : t("Resend code")}
                </Text>
              </Pressable>
              <Actions
                styles={styles}
                cancel={t("Cancel")}
                confirm={t("Verify code")}
                pending={pending}
                disabled={code.length !== 6}
                onCancel={close}
                onConfirm={() => void verify(code)}
              />
            </>
          ) : null}
          {step === "confirm" ? (
            <>
              <Text accessibilityRole="header" style={styles.title}>
                {t("Last step")}
              </Text>
              <Text style={styles.body}>
                {t("Type DELETE to permanently delete your account.")}
              </Text>
              <TextInput
                accessibilityLabel={t("Type DELETE")}
                autoCapitalize="characters"
                autoCorrect={false}
                autoFocus
                editable={!pending}
                onChangeText={setWord}
                placeholder={DELETE_WORD}
                placeholderTextColor={native.tertiaryLabel}
                spellCheck={false}
                style={[styles.input, styles.wordInput]}
                value={word}
              />
              <ErrorLine error={error} styles={styles} />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: word !== DELETE_WORD || pending }}
                disabled={word !== DELETE_WORD || pending}
                onPress={() => void remove()}
                style={[styles.danger, (word !== DELETE_WORD || pending) && styles.disabled]}
                testID="delete-account-final"
              >
                <Text style={styles.dangerText}>{t("Delete my account forever")}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={close} style={styles.link}>
                <Text style={styles.cancelText}>{t("Cancel")}</Text>
              </Pressable>
            </>
          ) : null}
          {step === "deleting" ? (
            <View accessibilityLiveRegion="polite" style={styles.center}>
              <ActivityIndicator color={mobileTokens().destructive} size="large" />
              <Text style={styles.title}>{t("Deleting your account…")}</Text>
              <Text style={[styles.body, styles.centerText]}>
                {t(
                  "Removing bots, computers and files. This can take up to a minute. Keep this window open.",
                )}
              </Text>
            </View>
          ) : null}
          {step === "done" ? (
            <View accessibilityLiveRegion="polite" style={styles.center}>
              <Text style={styles.doneMark}>✓</Text>
              <Text style={styles.title}>{t("Your account was deleted")}</Text>
              <Text style={[styles.body, styles.centerText]}>
                {t(
                  "We emailed you a confirmation. You are signed out. Thank you for trying Krypton.",
                )}
              </Text>
              <Pressable accessibilityRole="button" onPress={onSignedOut} style={styles.primary}>
                <Text style={styles.primaryText}>{t("Done")}</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

type Styles = ReturnType<typeof createStyles>;

function ErrorLine({ error, styles }: { error: string | null; styles: Styles }) {
  return error ? (
    <Text accessibilityRole="alert" style={styles.error}>
      {error}
    </Text>
  ) : null;
}

function Actions({
  styles,
  cancel,
  confirm,
  pending,
  disabled = false,
  onCancel,
  onConfirm,
}: {
  styles: Styles;
  cancel: string;
  confirm: string;
  pending: boolean;
  disabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const off = pending || disabled;
  return (
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" onPress={onCancel} style={styles.action}>
        <Text style={styles.cancelText}>{cancel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: off }}
        disabled={off}
        onPress={onConfirm}
        style={styles.action}
      >
        {pending ? (
          <ActivityIndicator color={mobileTokens().destructive} />
        ) : (
          <Text style={[styles.confirmText, off && styles.disabled]}>{confirm}</Text>
        )}
      </Pressable>
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "center",
      padding: 20,
      backgroundColor: tokens.overlay,
    },
    sheet: { flex: 1, paddingTop: 12, backgroundColor: native.page },
    sheetScroll: { flex: 1 },
    scroll: {
      flexGrow: 0,
      flexShrink: 1,
      maxHeight: "100%",
      borderRadius: 16,
      backgroundColor: native.page,
    },
    dialog: { padding: 20, gap: 12 },
    step: {
      color: native.secondaryLabel,
      fontSize: 12,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    title: { color: native.label, fontSize: 19, fontWeight: "700" },
    body: { color: native.secondaryLabel, fontSize: 15, lineHeight: 21 },
    list: {
      gap: 6,
      borderRadius: 12,
      backgroundColor: native.fill,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    item: { color: native.label, fontSize: 14, lineHeight: 20 },
    hint: { color: native.secondaryLabel, fontSize: 13, lineHeight: 18 },
    exportLink: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
    exportText: {
      color: native.label,
      fontSize: 15,
      fontWeight: "600",
      textDecorationLine: "underline",
    },
    reasonTitle: { color: native.label, fontSize: 15, fontWeight: "600", marginTop: 4 },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      minHeight: 36,
      justifyContent: "center",
      borderRadius: 18,
      borderWidth: 1,
      borderColor: native.separator,
      paddingHorizontal: 12,
    },
    chipOn: { backgroundColor: native.label, borderColor: native.label },
    chipText: { color: native.secondaryLabel, fontSize: 13 },
    chipTextOn: { color: native.page, fontWeight: "600" },
    reasonInput: { height: 84, paddingTop: 12, textAlignVertical: "top", fontSize: 15 },
    input: {
      height: 52,
      borderRadius: 12,
      backgroundColor: native.fill,
      color: native.label,
      paddingHorizontal: 14,
    },
    codeInput: {
      fontSize: 26,
      letterSpacing: 10,
      textAlign: "center",
      fontVariant: ["tabular-nums"],
    },
    wordInput: { fontSize: 18, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" },
    error: { color: tokens.destructive, fontSize: 14, lineHeight: 20 },
    actions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      alignItems: "center",
      gap: 12,
    },
    action: { minHeight: 48, minWidth: 48, justifyContent: "center", paddingHorizontal: 8 },
    cancelText: { color: native.label, fontSize: 16, fontWeight: "600", textAlign: "center" },
    confirmText: { color: tokens.destructive, fontSize: 16, fontWeight: "600" },
    link: { alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
    linkText: { color: native.secondaryLabel, fontSize: 14, fontVariant: ["tabular-nums"] },
    danger: {
      minHeight: 52,
      borderRadius: 12,
      backgroundColor: tokens.destructive,
      alignItems: "center",
      justifyContent: "center",
    },
    dangerText: { color: "#ffffff", fontSize: 16, fontWeight: "700" },
    disabled: { opacity: 0.45 },
    center: { alignItems: "center", gap: 12, paddingVertical: 16 },
    centerText: { textAlign: "center" },
    doneMark: { color: "#16a34a", fontSize: 44, fontWeight: "700" },
    primary: {
      marginTop: 4,
      minHeight: 48,
      alignSelf: "stretch",
      borderRadius: 12,
      backgroundColor: native.label,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryText: { color: native.page, fontSize: 16, fontWeight: "700" },
  });
}
