// Render both Register routes with synthetic reads; no operations are loaded.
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
const filters = "range=7d&status=closed";
const first = "?" + filters;
const second = first + "&page=2";
const rows = ["a", "b"].map(id => ({ id, shiftNumber: "Shift " + id, registerName: "Counter", status: "closed",
  openedAt: "2026-12-28T12:00:00Z", closedAt: "2026-12-28T13:00:00Z" }));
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
      if (/CoffeeRegister(Store|Current)/.test(query)) return { success: true, data: { open: [], lastClosed: [rows[0]] } };
      assert.match(query, /CoffeeRegisterShift/);
      if (mode === "failed") return { success: false };
      return { success: true, data: { registerShift: rows.find(row => row.id === id), filteredCount: 27,
        registerShifts: rows, movementsCount: 51, receiptsCount: 51, paymentsCount: 51, refundsCount: 51 } };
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
  const page = load(path.resolve("app/dashboard/(admin)/platform/register", id ? "[id]/page" : "page")).default;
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

test("same-day shift links keep history but never search or a searched page", async () => {
  for (const [query, expected] of [[second, second], [second + "&search=private&method=card", first]]) {
    const list = await screen(query);
    for (const row of rows) {
      assert.deepEqual(list.targets(row.shiftNumber), [directory + "/" + row.id + expected]);
      assert.deepEqual((await screen("/" + row.id + expected)).targets("Register"), [directory + expected]);
    }
    assert.deepEqual((await screen(query, "failed")).targets("Try again"), [directory + expected]);
  }
});

const pages = ["movementsPage", "receiptsPage", "paymentsPage", "refundsPage"];
const nested = pages.map(key => key + "=2").join("&");
const history = second.slice(1);

test("each Older and Newer changes only its own offset and preserves shift history", async () => {
  const path = directory + "/b?";
  const detail = await screen("/b?" + nested + "&" + history + "&returnTo=//outside");
  assert.deepEqual(detail.targets("Register"), [directory + second]);
  assert.deepEqual(detail.targets("Older"), pages.map(key => path + nested.replace(key + "=2", key + "=3") + "&" + history));
  assert.deepEqual(detail.targets("Newer"), pages.map(key => path + pages.filter(p => p !== key).map(p => p + "=2").join("&") + "&" + history));
  const last = await screen("/b?movementsPage=2&" + history);
  assert.deepEqual(last.targets("Newer"), [directory + "/b" + second]);
});

test("failed direct and nested reads retry the same shift and pages", async () => {
  for (const query of [second, "?" + nested + "&" + history]) {
    const failed = await screen("/a" + query, "failed");
    assert.match(failed.html, /Unable to load this shift/);
    assert.deepEqual(failed.targets("Register"), [directory + second]);
    assert.deepEqual(failed.targets("Try again"), [directory + "/a" + query]);
  }
});

test("invalid context, searches and payment views cannot travel on nested links", async () => {
  for (const query of ["", "?status=open&status=closed&page=2", "?status=bad&page=3", "?page=02", "?page=2&page=3", "?range=7d&search=private", "?view=payments&page=2", "?return=//outside"]) {
    const detail = await screen("/b" + query);
    assert.deepEqual(detail.targets("Register"), [directory]);
    assert.deepEqual(detail.targets("Older"), pages.map(key => directory + "/b?" + key + "=2"));
    assert.deepEqual((await screen("/b" + query, "failed")).targets("Try again"), [directory + "/b"]);
  }
});

test("legacy search keys never travel with nested offsets, even when repeated or encoded", async () => {
  const marker = encodeURIComponent("茶+desk@example.invalid");
  for (const raw of ["search=", "search=%20", "search=" + marker, "%73earch=" + marker + "&search=other"]) {
    const list = await screen(second + "&" + raw);
    assert.deepEqual(list.targets("Shift b"), [directory + "/b" + first]);
    assert.deepEqual((await screen(second + "&" + raw, "failed")).targets("Try again"), [directory + first]);
    const path = "/b?" + nested + "&" + history + "&" + raw;
    const detail = await screen(path);
    assert.deepEqual(detail.targets("Register"), [directory]);
    assert.deepEqual(detail.targets("Older"), pages.map(key => directory + "/b?" + nested.replace(key + "=2", key + "=3")));
    assert.deepEqual((await screen(path, "failed")).targets("Try again"), [directory + "/b?" + nested]);
  }
});
