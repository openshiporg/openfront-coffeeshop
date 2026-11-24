import type { Metadata } from "next";
import MembershipPage from "@/features/storefront/screens/MembershipPage";
import { storefrontTitle } from "@/features/storefront/lib/data/store";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: await storefrontTitle("Membership") };
}

type SearchParams = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  return <MembershipPage cancelled={params.checkout === "cancelled"} />;
}
