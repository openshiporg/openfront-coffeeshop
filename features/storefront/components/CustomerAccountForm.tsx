"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { customerAccountAction } from "../lib/data/account";

export function CustomerAccountForm({ next }: { next?: "/membership" } = {}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, action, pending] = useActionState(customerAccountAction, null);
  // A message belongs to the form that was sent: switching between Sign in and Create account clears it.
  const [showError, setShowError] = useState(true);
  // On the membership page this form sits under that page's own title.
  const Heading = next ? "h2" : "h1";
  return (
    <section className="sf-auth sf-panel" aria-labelledby="account-title">
      <Heading id="account-title" className="sf-display sf-page-title">{mode === "login" ? "Sign in" : "Create account"}</Heading>
      <div className="sf-track sf-track-fill" role="group" aria-label="Account mode">
        {(["login", "register"] as const).map((value) => (
          <button key={value} type="button" disabled={pending} className="sf-track-item" aria-pressed={mode === value} onClick={() => { setMode(value); setShowError(false); }}>
            {value === "login" ? "Sign in" : "Create account"}
          </button>
        ))}
      </div>
      <form action={action} onSubmit={() => setShowError(true)} className="sf-form-stack">
        <input type="hidden" name="mode" value={mode} />
        {next ? <input type="hidden" name="next" value={next} /> : null}
        {mode === "register" ? <label className="sf-form-label">Name<input name="name" className="sf-field" autoComplete="name" required maxLength={200} /></label> : null}
        <label className="sf-form-label">Email<input name="email" className="sf-field" type="email" autoComplete="email" required maxLength={320} /></label>
        <label className="sf-form-label">
          <span>Password{mode === "register" ? <span className="sf-optional"> at least 12 characters</span> : null}</span>
          <input name="password" className="sf-field" type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} required minLength={mode === "register" ? 12 : 1} maxLength={128} />
        </label>
        {error && showError ? <p className="sf-alert-error" role="alert">{error}</p> : null}
        <button className="sf-btn sf-btn-primary sf-btn-lg sf-btn-block" disabled={pending}>{pending ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}</button>
      </form>
      {mode === "login" ? <p className="sf-auth-foot"><Link href="/account/reset" className="sf-link">Forgot password?</Link></p> : null}
    </section>
  );
}
