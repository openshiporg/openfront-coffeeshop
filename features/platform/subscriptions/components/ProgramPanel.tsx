"use client";

import * as React from "react";
import Link from "next/link";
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
import { StatusDot } from "@/features/platform/components/StatusTitle";
import { setSubscriptionsEnabledAction } from "../actions/subscriptions";
import type { ProgramState } from "../lib/subscriptions";

/**
 * Whether the cafe sells memberships, and what is missing if it can't yet. Off is a complete state:
 * the storefront, checkout and register show nothing about memberships.
 */
export function ProgramPanel({ program, canChange }: { program: ProgramState; canChange: boolean }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmOff, setConfirmOff] = React.useState(false);
  const members = program.liveMembers + program.pastDueMembers;

  async function set(enabled: boolean) {
    setPending(true);
    setError(null);
    const result = await setSubscriptionsEnabledAction(enabled);
    setPending(false);
    setConfirmOff(false);
    if (!result.success) return setError(result.error);
    router.refresh();
  }

  return (
    <section aria-labelledby="subscriptions-program" className="rounded-[6px] border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="subscriptions-program" className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <StatusDot tone={program.enabled ? "emerald" : "zinc"} />
            {program.enabled ? "Subscriptions are on" : "Subscriptions are off"}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {program.enabled
              ? "Customers can join from the storefront. Members get their plan's benefit at checkout and at the register."
              : members
                ? `Closed to new members. ${members} ${members === 1 ? "member keeps" : "members keep"} their plan until they cancel or you end it.`
                : "Optional. While this is off, customers see nothing about memberships anywhere in the storefront, checkout or register."}
          </p>
        </div>
        {canChange ? (
          program.enabled
            ? <Button variant="outline" className="rounded-[6px]" disabled={pending} onClick={() => setConfirmOff(true)}>Turn off</Button>
            : <Button className="rounded-[6px]" disabled={pending || !program.canEnable} onClick={() => set(true)}>{pending ? "Turning on…" : "Turn on"}</Button>
        ) : null}
      </div>

      {!program.enabled && program.blockers.length ? (
        <ul className="mt-3 space-y-1.5 border-t pt-3 text-sm">
          {program.blockers.map((blocker) => (
            <li key={blocker} className="flex items-start gap-2">
              <span className="inline-flex h-[1lh] items-center"><StatusDot tone="amber" /></span>
              <span>
                {blocker}
                {blocker.includes("Store settings") ? <> <Link href="/dashboard/platform/store-settings" className="font-medium underline underline-offset-4">Open store settings</Link></> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {program.enabled && !program.billingReady ? (
        <p role="alert" className="mt-3 border-t pt-3 text-sm text-destructive">Card payments by Stripe are no longer set up, so nobody can join and renewals can&apos;t be confirmed. Fix online card payment in Store settings.</p>
      ) : null}
      {program.webhook === "missing_events" || program.webhook === "not_found" ? (
        <p role="alert" className="mt-3 border-t pt-3 text-sm text-amber-700 dark:text-amber-400">
          {program.webhook === "not_found"
            ? "Stripe has no webhook pointing at this site, so renewals and failed payments are only picked up when a member next opens their account or orders."
            : `The Stripe webhook for this site doesn't send ${program.missingEvents.join(", ")}. Until it does, renewals and failed payments are only picked up when a member next opens their account or orders.`}
          {" "}Add the events to the webhook endpoint in Stripe.
        </p>
      ) : null}
      <p role="alert" aria-live="assertive" className={error ? "mt-3 text-sm text-destructive" : "sr-only"}>{error || ""}</p>

      <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turn subscriptions off?</AlertDialogTitle>
            <AlertDialogDescription>
              The Membership page and links leave the storefront and nobody new can join.
              {members ? ` ${members} ${members === 1 ? "member keeps" : "members keep"} their plan and are still billed until they cancel or you end each one.` : " There are no members to affect."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep on</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={(event) => { event.preventDefault(); void set(false); }}>{pending ? "Turning off…" : "Turn off"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
