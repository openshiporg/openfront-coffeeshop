"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cancelSubscriptionRecordAction, manageSubscriptionAction } from "../actions/subscriptions";

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-member`);

type Confirm = null | "end_now" | "end_now_refund" | "cancel_record";
const CONFIRM_COPY: Record<Exclude<Confirm, null>, { title: string; body: string; action: string }> = {
  end_now: { title: "End this membership now?", body: "Billing stops and the benefit ends today. No refund is made. This can't be undone; the customer can join again.", action: "End now" },
  end_now_refund: { title: "End now and refund the last payment?", body: "Billing stops, the benefit ends today, and the last payment goes back to the member's card in full. This can't be undone.", action: "End and refund" },
  cancel_record: { title: "Cancel this record?", body: "This record was kept by hand and has no billing behind it. Cancelling it changes nothing for the customer.", action: "Cancel record" },
};

/** What staff can do to one membership. Each billed action changes Stripe first; the page then shows what Stripe says. */
export function MemberActions({ subscriptionId, status, billed, cancelAtPeriodEnd, refundable, canRefund }: {
  subscriptionId: string; status: string; billed: boolean; cancelAtPeriodEnd: boolean; refundable: boolean; canRefund: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState<Confirm>(null);
  const ended = status === "cancelled" || status === "expired";

  async function run(action: string) {
    setPending(action);
    setError(null);
    const result = action === "cancel_record" ? await cancelSubscriptionRecordAction(subscriptionId) : await manageSubscriptionAction(subscriptionId, action, newKey());
    setPending(null);
    setConfirm(null);
    if (!result.success) setError(result.error);
    router.refresh();
  }

  if (!billed) {
    if (ended) return null;
    return (
      <div className="grid gap-2">
        <Button variant="outline" className="rounded-[6px] text-destructive" disabled={Boolean(pending)} onClick={() => setConfirm("cancel_record")}>Cancel record</Button>
        <p role="alert" aria-live="assertive" className={error ? "text-sm text-destructive" : "sr-only"}>{error || ""}</p>
        <ConfirmDialog confirm={confirm} pending={pending} onClose={() => setConfirm(null)} onConfirm={run} />
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {status === "active" && !cancelAtPeriodEnd ? <Button variant="outline" className="rounded-[6px]" disabled={Boolean(pending)} onClick={() => run("cancel_renewal")}>{pending === "cancel_renewal" ? "Saving…" : "Cancel renewal"}</Button> : null}
        {status === "active" && cancelAtPeriodEnd ? <Button className="rounded-[6px]" disabled={Boolean(pending)} onClick={() => run("resume_renewal")}>{pending === "resume_renewal" ? "Saving…" : "Resume renewal"}</Button> : null}
        {!ended ? <Button variant="outline" className="rounded-[6px] text-destructive" disabled={Boolean(pending)} onClick={() => setConfirm("end_now")}>End now</Button> : null}
        {canRefund && refundable ? <Button variant="outline" className="rounded-[6px] text-destructive" disabled={Boolean(pending)} onClick={() => setConfirm("end_now_refund")}>{ended ? "Refund last payment" : "End now and refund"}</Button> : null}
        <Button variant="ghost" className="rounded-[6px]" disabled={Boolean(pending)} onClick={() => run("sync")}>{pending === "sync" ? "Checking…" : "Check with Stripe"}</Button>
      </div>
      <p role="alert" aria-live="assertive" className={error ? "text-sm text-destructive" : "sr-only"}>{error || ""}</p>
      <ConfirmDialog confirm={confirm} pending={pending} onClose={() => setConfirm(null)} onConfirm={run} ended={ended} />
    </div>
  );
}

function ConfirmDialog({ confirm, pending, onClose, onConfirm, ended = false }: { confirm: Confirm; pending: string | null; onClose(): void; onConfirm(action: string): void; ended?: boolean }) {
  const copy = confirm ? CONFIRM_COPY[confirm] : null;
  const refundOnly = confirm === "end_now_refund" && ended;
  return (
    <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{refundOnly ? "Refund the last payment?" : copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{refundOnly ? "The last payment goes back to the member's card in full. This can't be undone." : copy?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={Boolean(pending)}>Keep as is</AlertDialogCancel>
          <AlertDialogAction disabled={Boolean(pending)} onClick={(event) => { event.preventDefault(); if (confirm) onConfirm(confirm); }} className="bg-destructive text-white hover:bg-destructive/90">
            {pending ? "Working…" : refundOnly ? "Refund" : copy?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
