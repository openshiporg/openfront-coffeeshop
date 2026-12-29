// Render the Register detail route with synthetic reads; no operations are loaded.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const local = createRequire(path.resolve("package.json"));
const directory = "/dashboard/platform/register";
const shift = { id: "a", shiftNumber: "Shift a", registerName: "Counter", status: "closed",
  openedAt: "2026-12-28T12:00:00Z", closedAt: "2026-12-28T13:00:00Z" };
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  breadcrumbs[2].href && React.createElement("a", { href: breadcrumbs[2].href }, breadcrumbs[2].label), header, children);

async function screen(suffix: string, mode = "normal") {
  const { pathname, searchParams } = new URL(directory + suffix, "https://register.invalid");
  const id = pathname.slice(directory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "@/features/dashboard/actions/auth": { getAuthenticatedUser: async () => ({ success: true, data: { authenticatedItem: { role: { canManageOrders: true } } } }) },
    "@/features/dashboard/lib/keystoneClient": { keystoneClient: async (query: string) => {
      assert.match(query, /CoffeeRegisterShiftDetail/);
      if (mode === "failed") return { success: false };
      return { success: true, data: { registerShift: shift,
        cashMovements: [], posOrders: [], payments: [], refunds: [],
        movementsCount: 0, receiptsCount: 0, paymentsCount: 0, refundsCount: 0 } };
    } },
  };
  const cache = new Map<string, any>();
  function load(file: string): any {
    if (cache.has(file)) return cache.get(file);
    const out = {};
    cache.set(file, out);
    const source = file + (existsSync(file + ".tsx") ? ".tsx" : ".ts");
    const js = ts.transpileModule(readFileSync(source, "utf8"), { fileName: source, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    Function("exports", "require", js)(out, (key: string) => ports[key] ?? (key.startsWith("@/") ? load(path.resolve(key.slice(2)))
      : key.startsWith(".") ? load(path.resolve(path.dirname(file), key)) : local(key)));
    return out;
  }
  const page = load(path.resolve("app/dashboard/(admin)/platform/register", "[id]/page")).default;
  const entry = await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(Object.fromEntries(searchParams)) });
  const tree = await entry.type(entry.props);
  const html = renderToStaticMarkup(tree).replaceAll("&amp;", "&");
  return html.replace(/<[^>]+>/g, "");
}

const sections = ["movements", "receipts", "payments", "refunds"];
const labels = ["cash movements", "receipts", "payments", "refunds"];

test("empty sections describe what is shown, not whether records exist", async () => {
  const text = await screen("/a");
  for (const label of labels) assert.ok(text.includes(`No ${label} shown in this view.`));
});

test("only the paged section describes an empty later page", async () => {
  for (const [i, section] of sections.entries()) {
    const page = i + 3;
    const text = await screen(`/a?${section}Page=${page}`);
    for (const [j, label] of labels.entries()) {
      const scope = i === j ? `on page ${page}` : "in this view";
      assert.ok(text.includes(`No ${label} shown ${scope}.`));
    }
  }
});

test("failed shift reads do not describe visible results", async () => {
  const text = await screen("/a?paymentsPage=3", "failed");
  assert.match(text, /Unable to load this shift/);
  assert.doesNotMatch(text, /No (cash movements|receipts|payments|refunds)/);
});
