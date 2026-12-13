import { redirect } from "next/navigation";

/** The menu lives on the home page; /menu keeps the search and category filters and lands on the menu section. */
export default async function MenuIndexPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; category?: string | string[] }> }) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const name of ["q", "category"] as const) {
    const value = Array.isArray(params[name]) ? params[name][0] : params[name];
    if (value) query.set(name, value);
  }
  const qs = query.toString();
  redirect(`/${qs ? `?${qs}` : ""}#menu`);
}
