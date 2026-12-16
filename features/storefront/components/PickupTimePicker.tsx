"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, ChevronDown, Clock3 } from "lucide-react";
import { groupPickupSlots, pickupClock as clock } from "@/features/storefront/lib/hours";


/** "Eastern Time", for "Times in Eastern Time": never the raw "America/New_York". Empty when the store has no zone. */
function zoneName(timeZone: string | null | undefined) {
  if (!timeZone) return "";
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((part) => part.type === "timeZoneName")?.value;
    if (name && !/^(GMT|UTC)/.test(name)) return name;
  } catch {
    return "";
  }
  return `${(timeZone.split("/").pop() || timeZone).replace(/_/g, " ")} time`;
}

/**
 * "Pickup time · Today 7:50 PM" row that opens a popover of the slots, grouped by day.
 * The popover is portalled into the row's own container so it keeps the storefront's tokens and type.
 */
export function PickupTimePicker({
  slots,
  value,
  onChange,
  timeZone,
  requireChoice = false,
  disabled = false,
  variant = "row",
  align = "start",
}: {
  slots: Date[];
  value: Date | null;
  onChange: (time: number | null) => void;
  timeZone: string | null | undefined;
  requireChoice?: boolean;
  disabled?: boolean;
  /** "row": checkout's "Pickup time · Today 7:50 PM" field. "inline": the home pickup bar's "Pickup today 7:50 PM ⌄". */
  variant?: "row" | "inline";
  align?: "start" | "end";
}) {
  const [open, setOpen] = React.useState(false);
  const [container, setContainer] = React.useState<HTMLElement | null>(null);
  // Keep the list clear of the fixed phone tab bar.
  const [bottomInset, setBottomInset] = React.useState(12);
  const [minute, setMinute] = React.useState(() => Math.floor(Date.now() / 60_000));
  React.useEffect(() => {
    const refresh = () => setMinute(Math.floor(Date.now() / 60_000));
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const groups = React.useMemo(() => groupPickupSlots(slots, timeZone, new Date(minute * 60_000)), [slots, timeZone, minute]);
  const selectedRef = React.useRef<HTMLButtonElement | null>(null);
  const chosen = requireChoice ? null : value;
  const chosenGroup = chosen ? groups.find((group) => group.slots.some((slot) => slot.getTime() === chosen.getTime())) : null;
  const label = chosen ? `${chosenGroup?.label ?? ""} ${clock(chosen, timeZone)}`.trim() : requireChoice ? "Choose a time" : "ASAP";
  const earliest = slots[0]?.getTime();
  const inlineDay = chosenGroup && /^(Today|Tomorrow)$/.test(chosenGroup.label) ? chosenGroup.label.toLowerCase() : chosenGroup?.label;
  const inlineLabel = chosen ? `${inlineDay ?? ""} ${clock(chosen, timeZone)}`.trim() : slots.length ? label : null;

  return (
    <div ref={(node) => setContainer((node?.closest(".sf-root") as HTMLElement | null) ?? node)} className="sf-pickpick">
      <PopoverPrimitive.Root
        open={open}
        onOpenChange={(next) => {
          if (next) {
            const bar = document.querySelector<HTMLElement>(".sf-dock");
            const visible = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().height : 0;
            setBottomInset(Math.round(visible) + 12);
          }
          setMinute(Math.floor(Date.now() / 60_000));
          setOpen(next);
        }}
      >
        <PopoverPrimitive.Trigger asChild disabled={disabled || (variant === "inline" && !slots.length)}>
          {variant === "inline" ? (
            <button type="button" className="sf-pickpick-inline" aria-haspopup="listbox" aria-label={inlineLabel ? `Pickup ${inlineLabel}. Change pickup time` : "Pickup time unavailable"}>
              <Clock3 className="size-4 shrink-0" aria-hidden="true" />
              <span className="sf-pickpick-text">
                <span className="sf-pickpick-label">Pickup</span>
                <span className="sf-pickpick-value">{inlineLabel ?? "unavailable"}</span>
              </span>
              <ChevronDown className="sf-pickpick-chev size-4 shrink-0" aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="sf-pickpick-row" aria-haspopup="listbox">
              <Clock3 className="size-4 shrink-0" aria-hidden="true" />
              <span className="sf-pickpick-text">
                <span className="sf-pickpick-label">Pickup time</span>
                <span aria-hidden="true" className="sf-pickpick-dot">·</span>
                <span className="sf-pickpick-value">{label}</span>
              </span>
              <ChevronDown className="sf-pickpick-chev size-4 shrink-0" aria-hidden="true" />
            </button>
          )}
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal container={container}>
          <PopoverPrimitive.Content
            align={align}
            sideOffset={6}
            collisionPadding={{ top: 12, left: 12, right: 12, bottom: bottomInset }}
            className={`sf-pickpick-pop ${variant === "inline" ? "sf-pickpick-pop-wide" : ""}`}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (selectedRef.current ?? undefined)?.focus();
              selectedRef.current?.scrollIntoView({ block: "center" });
            }}
          >
            <div role="listbox" aria-label="Pickup time" className="sf-pickpick-list">
              {zoneName(timeZone) ? <p className="sf-pickpick-zone">Times in {zoneName(timeZone)}</p> : null}
              <button
                type="button"
                role="option"
                className="sf-pickpick-slot"
                ref={!requireChoice && !chosen ? selectedRef : undefined}
                aria-selected={!requireChoice && !chosen}
                onClick={() => { onChange(null); setOpen(false); }}
              >
                ASAP
              </button>
              {groups.map((group) => (
                <div key={group.key} role="group" aria-label={group.label} className="sf-pickpick-group">
                  <p className="sf-pickpick-day" aria-hidden="true">{group.label}</p>
                  <div className="sf-pickpick-grid">
                    {group.slots.map((slot) => {
                      const selected = chosen?.getTime() === slot.getTime();
                      return (
                        <button
                          key={slot.getTime()}
                          ref={selected ? selectedRef : undefined}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          aria-label={`${group.label} ${clock(slot, timeZone)}${slot.getTime() === earliest ? ", earliest" : ""}`}
                          className="sf-pickpick-slot"
                          onClick={() => {
                            onChange(slot.getTime());
                            setOpen(false);
                          }}
                        >
                          {selected ? <Check className="size-3.5" aria-hidden="true" /> : null}
                          {clock(slot, timeZone)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </div>
  );
}
