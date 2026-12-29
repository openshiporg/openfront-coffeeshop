"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { PillLink } from "@/features/platform/components/PillTabs";
import { parsePage } from "@/features/platform/inventory/lib/inventory";
import { SUPPLIER_STATUS_FILTERS, supplierListHref } from "../lib/suppliers";

// Directory filters only. The detail route owns po and poPage; never accept a destination URL.
function useDirectory() {
  const query = useSearchParams();
  const single = (key: string) => {
    const values = query?.getAll(key) ?? [];
    return values.length === 1 ? values[0] : "";
  };
  const status = SUPPLIER_STATUS_FILTERS.find(value => value === single("status"));
  const reset = query?.has("search") || (query?.has("status") && !status);
  return supplierListHref({
    search: "",
    status: status ?? "all",
    page: reset ? 1 : parsePage(single("page")),
  });
}

function useDetailHref(href: string) {
  const filters = useDirectory().split("?")[1];
  return filters ? href + (href.includes("?") ? "&" : "?") + filters : href;
}

export function DetailTab({ href, ...props }: ComponentProps<typeof PillLink>) {
  return <PillLink {...props} href={useDetailHref(href)} />;
}

export function DetailLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link {...props} href={useDetailHref(href)} />;
}

export function SupplierFrame({ title, header, children }: { title: string; header: ReactNode; children: ReactNode }) {
  const href = useDirectory();
  return <PageContainer title={title} header={header} breadcrumbs={[
    { type: "link", label: "Dashboard", href: "/dashboard" },
    { type: "link", label: "Suppliers", href },
    { type: "page", label: title },
  ]}>{children}</PageContainer>;
}
