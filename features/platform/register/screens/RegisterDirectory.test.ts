// Render the Register directory with synthetic reads; no operations are loaded.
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
const rows = ["a", "b"].map(id => ({ id, shiftNumber: "Shift " + id, registerName: "Counter", status: "closed",
  openedAt: "2026-12-28T12:00:00Z", closedAt: "2026-12-28T13:00:00Z" }));
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  breadcrumbs[2].href && React.createElement("a", { href: breadcrumbs[2].href }, breadcrumbs[2].label), header, children);

async function screen(suffix: string, size: number | null, total: number | null, failed = false) {
  const { pathname, searchParams } = new URL(directory + suffix, "https://register.invalid");
  const id = pathname.slice(directory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "@/features/dashboard/actions/auth": { getAuthenticatedUser: async () => ({ success: true, data: { authenticatedItem: { role: { canManageOrders: true } } } }) },
    "@/features/dashboard/lib/keystoneClient": { keystoneClient: async (query: string) => {
      if (/CoffeeRegister(Store|Current)/.test(query)) return { success: true, data: { open: [], lastClosed: [rows[0]] } };
      assert.match(query, /CoffeeRegister(Shifts|Payments)/);
      if (failed) return { success: false };
      const items = size === null ? null : rows.slice(0, size).map(row => ({ ...row,
        order: { id: row.id, orderNumber: "Order-" + row.id }, method: "cash", amount: 100 }));
      return { success: true, data: { filteredCount: total, registerShifts: items, payments: items,
        allCount: total, closedCount: total, openCount: total, methodAll: total, statusAll: total } };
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
  const page = load(path.resolve("app/dashboard/(admin)/platform/register", "page")).default;
  const query = Object.fromEntries(Array.from(searchParams.keys(), key => {
    const values = searchParams.getAll(key);
    return [key, values.length > 1 ? values : values[0]];
  }));
  const entry = await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) });
  const tree = await entry.type(entry.props);
  const html = renderToStaticMarkup(tree).replaceAll("&amp;", "&");
  const links = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, "").trim()]);
  return { html, targets: (label: string) => links.filter(([, text]) => text === label).map(([href]) => href) };
}

for (const view of ["shifts", "payments"]) {
  const root = view === "shifts" ? "" : "?view=payments";
  const third = root + (root ? "&" : "?") + "page=3";
  const filter = view === "shifts" ? "?status=closed" : "?view=payments&method=cash";
  test(view + ": empty results describe only this view, filter or page", async () => {
    assert.ok((await screen(root, 0, 0)).html.includes(`No ${view} shown in this view.`));
    assert.ok((await screen(filter, 0, 0)).html.includes(`No ${view} shown for these filters.`));
    for (const total of [0, 2, null]) {
      const stale = await screen(third, 0, total);
      assert.ok(stale.html.includes(`No ${view} shown on page 3.`));
      assert.deepEqual(stale.targets("Previous"), []);
    }
  });

  test(view + ": preserve rows and links without an inconsistent page denominator", async () => {
    for (const total of [0, 26, 51, 52, 105, null]) {
      const result = await screen(third, 2, total);
      for (const id of ["a", "b"]) assert.ok(result.html.includes((root ? "Order-" : "Shift ") + id));
      assert.doesNotMatch(result.html, /\(null\)|\(undefined\)|of NaN/);
      if (total === 52) assert.match(result.html, /Page 3 of 3/);
      else assert.doesNotMatch(result.html, /Page 3 of/);
      const url = directory + third;
      assert.deepEqual(result.targets("Previous"), total && total > 25 ? [url.replace("page=3", "page=2")] : []);
      assert.deepEqual(result.targets("Next"), total === 105 ? [url.replace("page=3", "page=4")] : []);
    }
  });

  test(view + ": missing collections and failed reads are not empty", async () => {
    for (const failed of [false, true]) {
      const result = await screen(root, null, null, failed);
      assert.match(result.html, /role="alert"/);
      assert.ok(result.html.includes((failed ? "Unable to load " : "Cannot display ") + view + "."));
      assert.ok(!result.html.includes("No " + view));
    }
  });
}
