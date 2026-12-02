// Sign-in: with the user's Microsoft account (the server sends the browser to Microsoft and
// back), or from the ERP sidebar. Only users an Admin has added get in. The demo workspace
// is browser-local sample data.
import { useEffect } from "react";
import { Icon } from "../components/Icon.tsx";
import { Brand } from "../components/ui.tsx";
import { ThemePicker } from "../components/Shell.tsx";
import { useApp, useAppState } from "../lib/store.ts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";

export function Login() {
  const { actions } = useApp();
  const { loginSeq, loginNotice } = useAppState();
  // A failed sign-in returns here with ?signin=<reason> (Microsoft) or ?sso=failed (ERP).
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const reason = query.get("signin"), sso = query.get("sso");
    if (!reason && sso !== "failed") return;
    history.replaceState(null, "", location.pathname);
    if (reason) actions.signInResult(reason);
    else actions.toast("ERP sign-in failed — sign in with your Microsoft account.", "error");
  }, [actions, loginSeq]);
  return (
    <div className="login grid min-h-dvh grid-cols-[1.05fr_1fr] gap-5 bg-background p-5 max-md:grid-cols-1 max-md:p-3">
      <div className="login-art relative flex flex-col overflow-hidden rounded-2xl bg-primary px-[9%] py-12 text-primary-foreground max-md:hidden">
        <Brand className="[&_.brand-label]:text-primary-foreground/75" />
        <div className="login-message my-auto py-16">
          <h1 className="max-w-[450px] font-display text-[clamp(32px,3.3vw,52px)] leading-[1.12] font-bold tracking-[-0.03em]">Every commitment.<br />Every payment.<br />One clear picture.</h1>
          <p className="mt-6 max-w-[360px] text-sm leading-relaxed text-primary-foreground/75">Your workspace for project budgets, Purchasing and Planning approvals, and Finance visibility.</p>
        </div>
        <div className="login-foot border-t border-primary-foreground/15 pt-6 text-xs text-primary-foreground/75">{"SUN SIYAM GROUP   /   PROJECT MONITORING"}</div>
      </div>
      <Card className="login-panel relative justify-center rounded-2xl px-6 py-12 max-md:min-h-[calc(100dvh-24px)]">
        <div className="login-appearance absolute top-6 right-6"><ThemePicker id="loginAppearance" /></div>
        <CardContent className="login-card mx-auto grid w-full max-w-[380px] gap-6 px-0">
          <div className="login-mobile-brand hidden max-md:block"><Brand className="text-foreground dark:[&_img]:invert" /></div>
          <div>
            <h2 id="pageTitle" className="font-display text-[32px] leading-tight font-bold tracking-[-0.025em]">Welcome back</h2>
            <p className="sub mt-2 text-[13px] text-muted-foreground">Sign in to your project workspace with your Sun Siyam Microsoft account.</p>
          </div>
          {loginNotice ? (
            <Alert id="loginNotice" role="status" className="login-notice"><AlertDescription>{loginNotice}</AlertDescription></Alert>
          ) : null}
          <Button className="w-full" data-action="microsoftSignIn" onClick={() => actions.signInWithMicrosoft()}>
            Sign in with Microsoft <Icon name="arrow" />
          </Button>
          <Separator />
          <div className="login-demo grid gap-3 text-center">
            <Button variant="outline" className="w-full" data-action="demo" onClick={() => actions.enterDemo()}>Explore demo workspace <Icon name="arrow" /></Button>
            <p className="help text-xs text-muted-foreground">Sample data only. Explore the portal and test workflows without changing live records.</p>
          </div>
          <div className="login-security flex items-center justify-center gap-2 text-center text-xs text-muted-foreground"><Icon name="shield" className="size-4 shrink-0" />Microsoft sign-in, for accounts added by an Admin</div>
        </CardContent>
      </Card>
    </div>
  );
}
