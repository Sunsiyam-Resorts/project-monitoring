// Sign-in: with the user's Microsoft account (the server sends the browser to Microsoft and
// back), or from the ERP sidebar. Only users an Admin has added get in. The page is the main
// green with a small white sign-in card, in the light appearance whatever the user chose.
import { useEffect, useState } from "react";
import { Brand } from "../components/ui.tsx";
import { useApp, useAppState } from "../lib/store.ts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";

export function Login() {
  const { actions } = useApp();
  const { loginSeq, loginNotice } = useAppState();
  // Set while the browser leaves for Microsoft, so the button shows it is working and is not pressed twice.
  const [redirecting, setRedirecting] = useState(false);
  // A failed sign-in returns here with ?signin=<reason> (Microsoft) or ?sso=failed (ERP).
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const reason = query.get("signin"), sso = query.get("sso");
    if (!reason && sso !== "failed") return;
    history.replaceState(null, "", location.pathname);
    if (reason) actions.signInResult(reason);
    else actions.toast("ERP sign-in failed — sign in with your Microsoft account.", "error");
  }, [actions, loginSeq]);
  // Coming back from Microsoft restores this page from the browser's cache: make the button usable again.
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => { if (e.persisted) setRedirecting(false); };
    addEventListener("pageshow", restored);
    return () => removeEventListener("pageshow", restored);
  }, []);
  const signIn = () => {
    setRedirecting(true);
    actions.signInWithMicrosoft();
  };
  return (
    <div data-theme="light" className="login grid min-h-dvh place-items-center bg-primary px-[7%] py-10 text-primary-foreground max-md:px-4">
      <div className="grid w-full max-w-[1040px] grid-cols-[1fr_auto] items-center gap-16 max-md:grid-cols-1">
        <div className="login-message selection:bg-primary-foreground selection:text-primary max-md:hidden">
          <h1 className="max-w-[450px] font-display text-[clamp(32px,3.3vw,52px)] leading-[1.12] font-bold tracking-[-0.03em]">Every commitment.<br />Every payment.<br />One clear picture<br />of every <mark className="login-highlight bg-primary-foreground px-[0.04em] text-primary">project.</mark></h1>
        </div>
        <Card className="login-panel w-[380px] max-w-full rounded-2xl border-0 px-6 pt-8 pb-6 shadow-xl max-md:justify-self-center">
          <CardContent className="login-card grid gap-6 px-0">
            <Brand className="items-center text-center [&_.brand-logo]:object-center" />
            <div className="login-welcome px-4 text-left">
              <h2 id="pageTitle" className="font-display text-[32px] leading-tight font-bold tracking-[-0.025em]">Welcome back</h2>
              <p className="sub mt-2 text-[13px] text-pretty text-muted-foreground">Sign in to your project workspace with your <span className="whitespace-nowrap">Sun Siyam</span> Microsoft account.</p>
            </div>
            {loginNotice ? (
              <Alert id="loginNotice" role="status" className="login-notice"><AlertDescription>{loginNotice}</AlertDescription></Alert>
            ) : null}
            <Button className="w-full" data-action="microsoftSignIn" disabled={redirecting} aria-busy={redirecting || undefined} onClick={signIn}>
              {redirecting ? <Spinner aria-hidden="true" role={undefined} aria-label={undefined} /> : (
                // Microsoft's four-square logo, one colour: the button's text colour shows through its shape.
                <span className="microsoft-logo size-4 shrink-0 bg-current mask-[url(/microsoft.svg)] mask-contain mask-center mask-no-repeat" aria-hidden="true" />
              )}
              {redirecting ? "Opening Microsoft sign-in…" : "Sign in with Microsoft"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
