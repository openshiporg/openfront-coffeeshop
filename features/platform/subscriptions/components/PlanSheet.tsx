"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { parseDollars } from "@/features/platform/catering/lib/store-time";
import { Segmented } from "@/features/platform/components/PillTabs";
import { describeSubscriptionTerms, subscriptionPlanErrors, termsFromPlan } from "@/features/keystone/mutations/subscriptionPolicy";
import { saveSubscriptionPlanAction } from "../actions/subscriptions";
import { PER_INTERVAL, type MenuItemOption, type PlanRecord } from "../lib/subscriptions";

type Draft = {
  name: string; description: string; status: string; price: string; billingInterval: string; benefit: "included" | "discount"; percent: string;
  itemScope: string; eligibleItemIds: string[]; extrasPolicy: string; dailyLimit: string; cycleLimit: string; minMinutesBetween: string;
};

function draftOf(plan: PlanRecord | null): Draft {
  if (!plan) return { name: "", description: "", status: "draft", price: "", billingInterval: "monthly", benefit: "included", percent: "50", itemScope: "all_drinks", eligibleItemIds: [], extrasPolicy: "charged", dailyLimit: "1", cycleLimit: "", minMinutesBetween: "" };
  const percentOff = plan.percentOff ?? 100;
  return {
    name: plan.name, description: plan.description || "", status: plan.status, price: (plan.priceCents / 100).toFixed(2), billingInterval: plan.billingInterval,
    benefit: percentOff === 100 ? "included" : "discount", percent: String(percentOff === 100 ? 50 : percentOff), itemScope: plan.itemScope,
    eligibleItemIds: plan.eligibleItems.map((item) => item.id), extrasPolicy: plan.extrasPolicy,
    dailyLimit: plan.dailyLimit == null ? "" : String(plan.dailyLimit), cycleLimit: plan.cycleLimit == null ? "" : String(plan.cycleLimit), minMinutesBetween: plan.minMinutesBetween ? String(plan.minMinutesBetween) : "",
  };
}

const whole = (text: string) => (text.trim() === "" ? null : /^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

/** The draft as the server will receive it; `problem` is the first thing to fix, in the merchant's words. */
function planOf(draft: Draft) {
  const price = parseDollars(draft.price);
  const record = {
    name: draft.name.trim(), priceCents: price.ok ? price.cents : Number.NaN, billingInterval: draft.billingInterval,
    percentOff: draft.benefit === "included" ? 100 : Number(draft.percent.trim() || Number.NaN), itemScope: draft.itemScope, extrasPolicy: draft.extrasPolicy,
    dailyLimit: whole(draft.dailyLimit), cycleLimit: whole(draft.cycleLimit), minMinutesBetween: whole(draft.minMinutesBetween) ?? 0,
  };
  const itemIds = draft.itemScope === "selected_items" ? draft.eligibleItemIds : [];
  const problem = (!price.ok && draft.price.trim() ? price.error : null) || subscriptionPlanErrors(record, itemIds.length)[0] || null;
  return { record, itemIds, problem };
}

export function PlanSheet({ plan, menuItems, currencyCode, members = 0 }: { plan: PlanRecord | null; menuItems: MenuItemOption[]; currencyCode: string; members?: number }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(plan));
  const [itemSearch, setItemSearch] = React.useState("");
  const [submitted, setSubmitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const id = plan?.id || "new";

  React.useEffect(() => {
    if (open) { setDraft(draftOf(plan)); setSubmitted(false); setError(null); setItemSearch(""); }
    // Reset only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const update = (patch: Partial<Draft>) => { setDraft((current) => ({ ...current, ...patch })); setError(null); };
  const { record, itemIds, problem } = planOf(draft);
  const names = new Map(menuItems.map((item) => [item.id, item.name]));
  const preview = problem ? null : describeSubscriptionTerms(termsFromPlan({ ...record, id }, itemIds, currencyCode), itemIds.map((itemId) => names.get(itemId) || "").filter(Boolean));
  const shownItems = menuItems.filter((item) => !itemSearch.trim() || `${item.name} ${item.category || ""}`.toLowerCase().includes(itemSearch.trim().toLowerCase()));

  function toggleItem(itemId: string, checked: boolean) {
    update({ eligibleItemIds: checked ? [...new Set([...draft.eligibleItemIds, itemId])] : draft.eligibleItemIds.filter((value) => value !== itemId) });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (problem) return;
    setPending(true);
    const result = await saveSubscriptionPlanAction({
      planId: plan?.id, name: record.name, description: draft.description.trim(), status: draft.status, priceCents: record.priceCents, billingInterval: record.billingInterval,
      percentOff: record.percentOff, itemScope: record.itemScope, eligibleItemIds: itemIds, extrasPolicy: record.extrasPolicy,
      dailyLimit: record.dailyLimit, cycleLimit: record.cycleLimit, minMinutesBetween: record.minMinutesBetween,
    });
    setPending(false);
    if (!result.success) return setError(result.error);
    setOpen(false);
    router.refresh();
  }

  const per = PER_INTERVAL[draft.billingInterval] || "month";
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {plan
        ? <Button variant="outline" size="sm" className="rounded-[6px]" onClick={() => setOpen(true)}>Edit<span className="sr-only"> {plan.name}</span></Button>
        : <Button className="rounded-[6px]" onClick={() => setOpen(true)}><Plus aria-hidden="true" />New plan</Button>}
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{plan ? `Edit ${plan.name}` : "New plan"}</SheetTitle>
          <SheetDescription>
            {plan && members
              ? `${members} ${members === 1 ? "member is" : "members are"} on this plan. Changes reach each of them at their next renewal; they keep the price they joined at. New members get the plan as saved.`
              : "A recurring price and what it takes off drinks. Customers see exactly the lines under “What members get”."}
          </SheetDescription>
        </SheetHeader>
        <form onSubmit={submit} noValidate className="mt-4 grid gap-5">
          <div className="grid gap-1.5">
            <Label htmlFor={`plan-name-${id}`}>Plan name</Label>
            <Input id={`plan-name-${id}`} value={draft.name} maxLength={80} placeholder="Regulars" onChange={(event) => update({ name: event.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`plan-description-${id}`}>Description <span className="font-normal text-muted-foreground">optional</span></Label>
            <Textarea id={`plan-description-${id}`} value={draft.description} maxLength={240} className="min-h-16 rounded-[6px]" placeholder="For people who are here most days." onChange={(event) => update({ description: event.target.value })} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={`plan-price-${id}`}>Price</Label>
              <Input id={`plan-price-${id}`} inputMode="decimal" placeholder="15.00" value={draft.price} onChange={(event) => update({ price: event.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Billed</span>
              <Segmented label="Billing interval" value={draft.billingInterval} onChange={(value) => update({ billingInterval: value })} options={[{ value: "weekly", label: "Every week" }, { value: "monthly", label: "Every month" }]} />
            </div>
          </div>

          <fieldset className="grid gap-3 border-t pt-4">
            <legend className="text-sm font-semibold">Benefit</legend>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Covered drinks are</span>
              <Segmented label="Benefit" value={draft.benefit} onChange={(value) => update({ benefit: value })} options={[{ value: "included", label: "Included (free)" }, { value: "discount", label: "Discounted" }]} />
            </div>
            {draft.benefit === "discount" ? (
              <div className="grid max-w-40 gap-1.5">
                <Label htmlFor={`plan-percent-${id}`}>Percent off</Label>
                <Input id={`plan-percent-${id}`} inputMode="numeric" value={draft.percent} maxLength={2} onChange={(event) => update({ percent: event.target.value })} />
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Covers</span>
              <Segmented label="Covered items" value={draft.itemScope} onChange={(value) => update({ itemScope: value })} options={[{ value: "all_drinks", label: "All drinks" }, { value: "selected_items", label: "Chosen items" }]} />
              <p className="text-xs text-muted-foreground">{draft.itemScope === "all_drinks" ? "Everything made at the espresso, cold and brew bars, including drinks you add later. Food, beans and retail are never covered." : "Only the items ticked below."}</p>
            </div>
            {draft.itemScope === "selected_items" ? (
              <div className="grid gap-2">
                <Label htmlFor={`plan-items-${id}`} className="sr-only">Find a menu item</Label>
                <Input id={`plan-items-${id}`} type="search" value={itemSearch} placeholder="Find a menu item" onChange={(event) => setItemSearch(event.target.value)} />
                {menuItems.length ? (
                  <ul className="max-h-56 divide-y overflow-y-auto rounded-[6px] border" aria-label="Menu items the plan covers">
                    {shownItems.map((item) => (
                      <li key={item.id}>
                        <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50">
                          <Checkbox checked={draft.eligibleItemIds.includes(item.id)} onCheckedChange={(checked) => toggleItem(item.id, checked === true)} />
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          {item.category ? <span className="shrink-0 text-xs text-muted-foreground">{item.category}</span> : null}
                        </label>
                      </li>
                    ))}
                    {!shownItems.length ? <li className="px-3 py-3 text-sm text-muted-foreground">No menu item matches.</li> : null}
                  </ul>
                ) : <p className="rounded-[6px] border border-dashed px-3 py-3 text-sm text-muted-foreground">The menu couldn&apos;t be listed with your access. Use “All drinks”, or ask someone who manages the menu.</p>}
                <p className="text-xs tabular-nums text-muted-foreground">{draft.eligibleItemIds.length} chosen</p>
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">Size, milk and extras</span>
              <Segmented label="Extras" value={draft.extrasPolicy} onChange={(value) => update({ extrasPolicy: value })} options={[{ value: "charged", label: "Charged at menu price" }, { value: "included", label: "Covered like the drink" }]} />
            </div>
          </fieldset>

          <fieldset className="grid gap-3 border-t pt-4">
            <legend className="text-sm font-semibold">Limits</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor={`plan-daily-${id}`}>Drinks a day</Label>
                <Input id={`plan-daily-${id}`} inputMode="numeric" placeholder="No limit" value={draft.dailyLimit} onChange={(event) => update({ dailyLimit: event.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`plan-cycle-${id}`}>Drinks a {per}</Label>
                <Input id={`plan-cycle-${id}`} inputMode="numeric" placeholder="No limit" value={draft.cycleLimit} onChange={(event) => update({ cycleLimit: event.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`plan-gap-${id}`}>Minutes between</Label>
                <Input id={`plan-gap-${id}`} inputMode="numeric" placeholder="None" value={draft.minMinutesBetween} onChange={(event) => update({ minMinutesBetween: event.target.value })} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">A day is your store&apos;s calendar day. The {per} is each member&apos;s own billing period, starting the day they joined. Leave a box empty for no limit.</p>
          </fieldset>

          <div className="grid gap-1.5 border-t pt-4">
            <span className="text-sm font-medium">Status</span>
            <Segmented label="Plan status" value={draft.status} onChange={(value) => update({ status: value })} options={[{ value: "draft", label: "Draft" }, { value: "active", label: "On sale" }, { value: "archived", label: "Closed" }]} />
            <p className="text-xs text-muted-foreground">{draft.status === "active" ? "Customers can join while subscriptions are on." : draft.status === "archived" ? "Nobody new can join. Current members stay on it." : "Not shown to customers."}</p>
          </div>

          <div className="rounded-[6px] border bg-muted/30 p-3">
            <p className="text-sm font-medium">What members get</p>
            {preview ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{preview.map((line) => <li key={line}>{line}</li>)}</ul> : <p className="mt-1 text-sm text-muted-foreground">Fill in the plan to see it as customers will.</p>}
          </div>

          {(submitted && problem) || error ? <p role="alert" className="rounded-[6px] border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error || problem}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" className="rounded-[6px]" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" className="rounded-[6px]" disabled={pending}>{pending ? "Saving…" : plan ? "Save plan" : "Create plan"}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
