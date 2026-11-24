"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { changeMembershipRenewal } from "@/features/storefront/lib/data/membership";

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-member`;
}

/** Cancel (with the date it ends, confirmed in place) or keep a membership that was set to end. */
export function MembershipActions({ ending, endsOn, unpaid }: { ending: boolean; endsOn: string | null; unpaid: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function change(resume: boolean) {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await changeMembershipRenewal({ resume, idempotencyKey: newKey() }).catch(() => ({ ok: false as const, error: "That change didn't go through. Try again." }));
    setPending(false);
    if (!result.ok) return setError(result.error);
    setConfirming(false);
    router.refresh();
  }

  return (
    <div className="grid gap-2">
      {ending ? (
        <button type="button" className="sf-btn" disabled={pending} onClick={() => change(true)}>{pending ? "Please wait…" : "Keep my membership"}</button>
      ) : confirming ? (
        <div className="grid gap-2" role="group" aria-label="Confirm cancellation">
          <p className="sf-fine">
            {unpaid ? "Your membership ends now and the unpaid renewal is dropped." : endsOn ? `You keep the benefit until ${endsOn}, then it ends. No further charges.` : "It ends at the end of the period you paid for. No further charges."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="sf-btn sf-btn-ink" disabled={pending} onClick={() => change(false)}>{pending ? "Cancelling…" : "Cancel membership"}</button>
            <button type="button" className="sf-btn sf-btn-ghost" disabled={pending} onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        </div>
      ) : (
        <button type="button" className="sf-btn sf-btn-ghost" onClick={() => setConfirming(true)}>Cancel membership</button>
      )}
      {error ? <p className="sf-alert-error" role="alert">{error}</p> : null}
    </div>
  );
}
