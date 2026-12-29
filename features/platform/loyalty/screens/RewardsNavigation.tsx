"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { loyaltyListHref, parseLoyaltyListView } from "../lib/loyaltyView";

// Reconstruct only known filters, never a supplied return URL or guest search.
function useDirectory() {
  const params = useSearchParams();
  const one = (key: string) => {
    const values = params?.getAll(key) ?? [];
    return values.length === 1 ? values[0] : undefined;
  };
  const view = parseLoyaltyListView({ status: one("status"), tier: one("tier"), sort: one("sort"), page: one("page") });
  const invalid = (["status", "tier", "sort", "page"] as const).some(key =>
    params?.has(key) && one(key) !== String(view[key])
  );
  return loyaltyListHref({ ...view, page: invalid || params?.has("search") ? 1 : view.page });
}

export function HistoryLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const filters = useDirectory().split("?")[1];
  return <Link {...props} href={filters ? href + (href.includes("?") ? "&" : "?") + filters : href} />;
}

export function RewardsFrame({ title, header, children }: { title: string; header: ReactNode; children: ReactNode }) {
  const href = useDirectory();
  return <PageContainer title={title} header={header} breadcrumbs={[
    { type: "link", label: "Dashboard", href: "/dashboard" },
    { type: "page", label: "Platform" },
    { type: "link", label: "Rewards", href },
    { type: "page", label: title },
  ]}>{children}</PageContainer>;
}
