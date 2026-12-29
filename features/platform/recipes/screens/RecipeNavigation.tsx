"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { RECIPE_STATUS_FILTERS, recipesHref } from "../lib/recipeTypes";

// Keep only directory state, never a search term, a searched page offset or a supplied URL.
function useDirectory() {
  const query = useSearchParams();
  const statuses = query?.getAll("status") ?? [];
  const pages = query?.getAll("page") ?? [];
  const status = statuses.length === 1 ? RECIPE_STATUS_FILTERS.find(value => value === statuses[0]) : undefined;
  const page = pages.length === 1 && /^[1-9]\d{0,4}$/.test(pages[0]) ? Number(pages[0]) : 1;
  const reset = query?.has("search") || (statuses.length > 0 && !status) || page > 10000;
  return recipesHref({ status, page: reset ? 1 : page });
}

export function RecipeRetry({ recipeId, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { recipeId: string }) {
  const filters = useDirectory().slice(recipesHref({}).length);
  return <Link {...props} href={`/dashboard/platform/recipes/${recipeId}${filters}`}>Try again</Link>;
}

export function RecipeFrame({ title, header, children }: { title: string; header?: ReactNode; children: ReactNode }) {
  const href = useDirectory();
  return <PageContainer title={title} header={header} breadcrumbs={[
    { type: "link", label: "Dashboard", href: "/dashboard" },
    { type: "page", label: "Platform" },
    { type: "link", label: "Recipes", href },
    { type: "page", label: title },
  ]}>{children}</PageContainer>;
}
