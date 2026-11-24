"use client";

import * as React from "react";
import { X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { lookupPosMembersAction } from "../actions/create-pos-order";
import type { PosMember } from "../types";

function left(member: PosMember) {
  if (!member.entitled) return member.note || "Benefit not available";
  const parts = [member.summary];
  if (member.remainingToday != null) parts.push(`${member.remainingToday} left today`);
  if (member.remainingThisPeriod != null) parts.push(`${member.remainingThisPeriod} left this period`);
  if (member.waitMinutes > 0) parts.push(`next drink in ${member.waitMinutes} min`);
  return parts.filter(Boolean).join(" · ");
}

/**
 * Attach a member to the ticket by name, email or the code on their account page. The server prices
 * the ticket with their plan; this field only chooses who.
 */
export function PosMemberField({ member, onChange, disabled }: { member: PosMember | null; onChange(member: PosMember | null): void; disabled: boolean }) {
  const [search, setSearch] = React.useState("");
  const [state, setState] = React.useState<{ status: "idle" | "searching" | "error" } | { status: "results"; members: PosMember[] }>({ status: "idle" });

  React.useEffect(() => {
    const term = search.trim();
    if (term.length < 2) {
      setState({ status: "idle" });
      return;
    }
    let active = true;
    setState({ status: "searching" });
    const timer = window.setTimeout(async () => {
      const result = await lookupPosMembersAction(term).catch(() => null);
      if (!active) return;
      setState(result ? { status: "results", members: result } : { status: "error" });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search]);

  if (member) {
    return (
      <div className="flex items-start justify-between gap-2 rounded-[6px] border px-3 py-2 text-sm">
        <div className="min-w-0">
          <p className="font-medium [overflow-wrap:anywhere]">{member.memberName} · {member.planName}</p>
          <p className={member.entitled ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}>{left(member)}</p>
        </div>
        <button type="button" className="inline-flex size-9 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" disabled={disabled} aria-label={`Remove ${member.memberName} from this ticket`} onClick={() => onChange(null)}>
          <X className="size-4" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor="pos-member-search">Member</Label>
      <Input id="pos-member-search" className="h-11 rounded-[6px] text-base md:text-sm" value={search} maxLength={120} disabled={disabled} placeholder="Name, email or member code" autoComplete="off" onChange={(event) => setSearch(event.target.value)} />
      <div aria-live="polite" className="text-sm text-muted-foreground empty:hidden">
        {state.status === "searching" ? "Searching…" : null}
        {state.status === "error" ? <span className="text-destructive">Members couldn&apos;t be searched. Try again.</span> : null}
        {state.status === "results" && !state.members.length ? "No member matches." : null}
      </div>
      {state.status === "results" && state.members.length ? (
        <ul className="divide-y rounded-[6px] border">
          {state.members.map((match) => (
            <li key={match.subscriptionId}>
              <button type="button" className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-muted/50 disabled:opacity-50" disabled={disabled} onClick={() => { onChange(match); setSearch(""); }}>
                <span className="font-medium [overflow-wrap:anywhere]">{match.memberName} <span className="font-normal text-muted-foreground">{match.memberEmail}</span></span>
                <span className={match.entitled ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}>{match.planName} · {left(match)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
