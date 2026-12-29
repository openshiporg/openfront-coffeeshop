"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { parseRegisterListState, registerListHref } from "../lib/registerView";

const root = "/dashboard/platform/register";

// The list parser discards duplicate search keys. Discard their page too.
export function ShiftHistoryLink({ id, history, className, children }: {
  id?: string; history: string; className: string; children: ReactNode;
}) {
  const query = useSearchParams();
  const filters = new URLSearchParams(history.split("?")[1]);
  if (query?.has("search")) filters.delete("page");
  const suffix = filters.size ? "?" + filters.toString() : "";
  if (!id) return <a className={className} href={root + suffix}>{children}</a>;
  return <Link className={className} href={`${root}/${id}${suffix}`}>{children}</Link>;
}

// Only canonical shift-directory fields may travel alongside the detail pager.
function useShiftHistory() {
  const query = useSearchParams();
  if (!query || query.has("view") || query.has("search")) return root;
  const keys = ["range", "status", "page"] as const;
  const state = parseRegisterListState(Object.fromEntries(keys.map(key => [key, query.get(key) ?? undefined])));
  for (const key of keys) {
    const values = query.getAll(key);
    if (values.length > 1 || (values.length && values[0] !== String(state[key]))) return root;
  }
  return registerListHref(state);
}

export function ShiftLink({ path, children, retry }: { path: string; children: ReactNode; retry?: boolean }) {
  const filters = useShiftHistory().split("?")[1];
  const href = filters ? path + (path.includes("?") ? "&" : "?") + filters : path;
  if (retry) return <a className="underline" href={href}>{children}</a>;
  return (
    <Button asChild size="sm" variant="outline" className="rounded-[6px]">
      <Link href={href} scroll={false}>{children}</Link>
    </Button>
  );
}

export function ShiftFrame({ title, label, header, children }: {
  title: string; label: string; header: ReactNode; children: ReactNode;
}) {
  const href = useShiftHistory();
  return <PageContainer title={title} header={header} breadcrumbs={[
    { type: "link", label: "Dashboard", href: "/dashboard" },
    { type: "page", label: "Platform" },
    { type: "link", label: "Register", href },
    { type: "page", label },
  ]}>{children}</PageContainer>;
}
