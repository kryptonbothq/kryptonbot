// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import "./zod-config";
import "./monitoring-bootstrap";
import { rememberSignupAttribution } from "@krypton/core/signup-attribution";
import { BotAvatarActivityProvider, Toaster, TooltipProvider } from "@krypton/ui-web";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation } from "react-router-dom";
import { App } from "./App";
import { ClientUpdateToast } from "./components/ClientUpdateToast";
import { DesktopUpdatesProvider } from "./components/DesktopUpdates";
import { I18nBootstrap } from "./components/I18nBootstrap";
import { captureReferral } from "./lib/billing/referral";
import { settleBootSplash } from "./lib/boot-splash";
import { webLogoAvatarActivity } from "./lib/bots/logo-avatar-activity";
import { voiceWorkInProgress } from "./lib/calls/call-activity";
import { applyUiDirection } from "./lib/locale/apply-ui-direction";
import { resolveUiLocale } from "./lib/locale/ui-locale";
import { relayOAuthReturn } from "./lib/oauth-redirect"; // Krypton fork hook
import { clientUpdates } from "./lib/platform/client-update";
import { reportCaughtReactError } from "./lib/platform/monitoring";
import { markAfterPaint, markOnce } from "./lib/platform/performance";
import { installPreloadRecovery } from "./lib/platform/preload-recovery";
import { applyUiAppearance, watchSystemAppearance } from "./lib/preferences/ui-appearance";
import { queryClient } from "./lib/query/query";
import { registerServiceWorker } from "./pwa/register";
import { lockStandaloneZoom } from "./pwa/standalone";
import "./styles.css";

markOnce("krypton:renderer:module-evaluated");
installPreloadRecovery(window, undefined, voiceWorkInProgress);
clientUpdates().install();
registerServiceWorker();
lockStandaloneZoom();
applyUiDirection(resolveUiLocale());
applyUiAppearance();
captureReferral(window.location.search);
relayOAuthReturn(); // Krypton fork hook: desktop sign-in window hands its return to the app

function PerformanceProbe() {
  useLayoutEffect(() => {
    markOnce("krypton:renderer:first-react-commit");
    markAfterPaint("krypton:renderer:first-react-painted");
    settleBootSplash();
  }, []);
  return null;
}

/** A route change is a safe moment to move onto a newer deployment. */
function ClientUpdateOnNavigate() {
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useEffect(() => {
    if (pathname === previous.current) return;
    previous.current = pathname;
    clientUpdates().navigated();
  }, [pathname]);
  return null;
}

function SignupAttributionOnNavigate() {
  const { pathname, search } = useLocation();
  useLayoutEffect(() => {
    rememberSignupAttribution(window);
  }, [pathname, search]);
  return null;
}

function AppearanceSync() {
  useEffect(() => watchSystemAppearance(), []);
  return null;
}

createRoot(document.getElementById("root")!, { onCaughtError: reportCaughtReactError }).render(
  <StrictMode>
    <PerformanceProbe />
    <AppearanceSync />
    <I18nBootstrap>
      {/* Router state updates must not be transitions: under sustained urgent
          updates (SSE churn while a run streams) a pending navigation is
          preempted indefinitely — useSearchParams/useParams then keep serving
          the stale location, so deep links (?m=) and thread switches never
          land while the URL already moved. */}
      <BrowserRouter useTransitions={false}>
        <SignupAttributionOnNavigate />
        <ClientUpdateOnNavigate />
        <QueryClientProvider client={queryClient}>
          <DesktopUpdatesProvider>
            {/* Wait for a pause, so passing over icons does not flash their labels. */}
            <TooltipProvider delay={500}>
              <BotAvatarActivityProvider source={webLogoAvatarActivity}>
                <App />
              </BotAvatarActivityProvider>
            </TooltipProvider>
            <Toaster />
            <ClientUpdateToast />
          </DesktopUpdatesProvider>
        </QueryClientProvider>
      </BrowserRouter>
    </I18nBootstrap>
  </StrictMode>,
);
