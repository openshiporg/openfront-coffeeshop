// Render both Rewards routes with synthetic reads; no account actions are loaded.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const local = createRequire(path.resolve("package.json"));
const directory = "/dashboard/platform/loyalty";
const filters = "status=paused&tier=regular&sort=lifetime_points";
const first = "?" + filters;
const second = first + "&page=2";
const rows = ["a", "b"].map(id => ({ id, displayName: "Test guest", status: "paused", tier: "regular", events: [], orders: [], eventsCount: 26, ordersCount: 26 }));
const blank = () => null;
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  React.createElement("a", { href: breadcrumbs[2].href }, breadcrumbs[2].label), header, children);

async function screen(suffix: string, mode = "normal") {
  const { pathname, searchParams } = new URL(directory + suffix, "https://rewards.invalid");
  const id = pathname.slice(directory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "../components/LoyaltyAccountActions": { LoyaltyAccountActions: blank },
    "@/features/platform/inventory/components/LinkSelect": { LinkSelect: blank },
    "@/features/dashboard/lib/keystoneClient": { keystoneClient: async () => mode === "failed" ? { success: false } : {
      success: true, data: id ? { loyaltyAccount: rows.find(row => row.id === id), subscriptions: [] } : {
        loyaltyAccounts: mode === "empty" ? [] : rows, filteredCount: mode === "empty" ? 0 : 27,
        authenticatedItem: { role: { canManageLoyalty: true } },
      },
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
  const page = load(path.resolve("app/dashboard/(admin)/platform/loyalty", id ? "[id]/page" : "page")).default;
  const entry = await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(Object.fromEntries(searchParams)) });
  const tree = await entry.type(entry.props);
  const html = renderToStaticMarkup(tree).replaceAll("&amp;", "&");
  const links = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, "").trim()]);
  return { html, targets: (label: string) => links.filter(([, text]) => text === label).map(([href]) => href) };
}

test("same-name links keep each target and safe context, without changing Adjust", async () => {
  for (const search of ["", "&search=synthetic%2Bterm"]) {
    const list = await screen(second + search);
    assert.deepEqual(list.targets("Test guest"), rows.map(row => directory + "/" + row.id + (search ? first : second)));
    assert.deepEqual(list.targets("Adjust"), rows.map(row => directory + "/" + row.id + "?adjust=1"));
  }
});

test("detail history and retry carry both offsets and return to the same directory", async () => {
  const visit = "/b?eventsPage=2&ordersPage=2&" + second.slice(1);
  const detail = await screen(visit);
  assert.deepEqual(detail.targets("Rewards"), [directory + second]);
  assert.deepEqual(detail.targets("Newer").sort(), ["eventsPage", "ordersPage"].map(key => directory + "/b?" + key + "=2&" + second.slice(1)));
  const failed = await screen(visit, "failed");
  assert.match(failed.html, /role="alert"/);
  assert.deepEqual(failed.targets("Try again"), [directory + visit]);
  assert.deepEqual(failed.targets("Rewards"), [directory + second]);
  assert.deepEqual((await screen(visit + "&search=term", "failed")).targets("Try again"), [directory + "/b?eventsPage=2&ordersPage=2&" + filters]);
});

test("unknown, repeated and malformed context never supplies a destination or unrelated page", async () => {
  for (const query of ["", "?status=paused&status=all&page=2", "?page=9bad", "?tier=bad&page=2", "?return=//bad"]) {
    assert.deepEqual((await screen("/a" + query)).targets("Rewards"), [directory]);
  }
});

test("failed and empty directories differ; stale pages recover within their view", async () => {
  const failed = await screen(second, "failed");
  assert.match(failed.html, /role="alert"/);
  assert.deepEqual(failed.targets("Try again"), [directory + second]);
  assert.match((await screen(first, "empty")).html, /No rewards accounts in this view/);
  const stale = await screen(second, "empty");
  assert.deepEqual(stale.targets("First page"), [directory + first]);
  assert.doesNotMatch(stale.html, /No rewards accounts/);
  const history = await screen("/b?eventsPage=4&ordersPage=5&" + filters);
  assert.deepEqual(history.targets("First page").sort(), [directory + "/b?eventsPage=4&" + filters, directory + "/b?ordersPage=5&" + filters]);
  assert.doesNotMatch(history.html, /No orders\.|No ledger entries\.|4\/2|5\/2/);
});
