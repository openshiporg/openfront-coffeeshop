"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { INVENTORY_CATEGORIES, INVENTORY_TABS, inventoryListHref, parsePage } from "../lib/inventory";

// Rebuild only the list's allowed filters. Never accept a destination URL.
function useListHref() {
  const query = useSearchParams();
  const single = (key: string) => {
    const values = query?.getAll(key) ?? [];
    return values.length === 1 ? values[0] : "";
  };
  const stock = INVENTORY_TABS.find(value => value === single("stock")) ?? "reorder";
  const category = INVENTORY_CATEGORIES.find(option => option.value === single("category"))?.value ?? "";
  const page = parsePage(single("page"));
  // Legacy URLs may carry a search (even repeated or empty). Never replay its offset.
  const reset = query?.has("search") || stock === "reorder" ||
    (query?.has("category") && (!category || category !== single("category"))) ||
    single("page") !== String(page);
  return inventoryListHref({ stock, category, search: "", page: reset ? 1 : page });
}

export function InventoryPageLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const filters = useListHref().split("?")[1];
  const separator = href.includes("?") ? "&" : "?";
  return <Link {...props} href={filters ? href + separator + filters : href} />;
}

export function InventoryDetailFrame({ title, itemLabel, header, children }: {
  title: string; itemLabel: string; header: ReactNode; children: ReactNode;
}) {
  const href = useListHref();
  return (
    <PageContainer title={title} header={header} breadcrumbs={[
      { type: "link", label: "Dashboard", href: "/dashboard" },
      { type: "link", label: "Inventory", href },
      { type: "page", label: itemLabel },
    ]}>
      {children}
    </PageContainer>
  );
}
