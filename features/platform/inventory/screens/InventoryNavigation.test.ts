// Exercise both route wrappers and screens. Inventory reads are inert and no stock command is loaded.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const local = createRequire(path.resolve("package.json"));
const inventory = "/dashboard/platform/inventory";
const url = (suffix: string) => inventory + suffix;
const filters = "search=Oat+%26+Soy&category=milk";
const first = "?category=milk&stock=out";
const second = first + "&page=2";
const item = (id: string, sku: string) => ({ id, sku, name: "Oat & Soy", category: "milk", unit: "l", currentStock: 0, reorderPoint: 1,
  inventoryLots: [], menuItems: [], purchaseOrders: [], wasteLogs: [], stockMovementsCount: 26 });
const rows = [item("a", "OAT-01"), item("b", "OAT-02")];
const blank = () => null;
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  React.createElement("a", { href: breadcrumbs[1].href }, breadcrumbs[1].label), header, children);

async function screen(suffix: string, mode = "normal") {
  const { pathname, searchParams } = new URL(url(suffix), "https://inventory.invalid");
  const id = pathname.slice(inventory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "../components/InventoryItemDrawer": { InventoryItemDrawer: blank }, "../components/PurchasingLists": {},
    "../components/LinkSelect": { LinkSelect: blank },
    "../actions/inventory": {
      loadInventoryList: async ({ stock }: any) => {
        if (mode === "unavailable" || (mode === "failed" && stock === "low")) return { success: false };
        const items = stock === "low" || mode === "empty" ? [] : rows;
        return { success: true, data: { items, total: items.length, counts: { all: items.length, low: 0, out: items.length } } };
      },
      loadInventoryDetail: async (key: string) => mode === "failed" ? { success: false } :
        { success: true, data: { item: rows.find(row => row.id === key), movements: [] } },
    },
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
  const page = load(path.resolve("app/dashboard/(admin)/platform/inventory", id ? "[id]/page" : "page")).default;
  const entry = await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(Object.fromEntries(searchParams)) });
  const tree = await entry.type(entry.props);
  function formKey(node: any): string | null {
    if (Array.isArray(node)) return node.map(formKey).find(key => key != null) ?? null;
    if (!node?.props) return null;
    return node.type === "form" ? node.key : formKey(node.props.children);
  }
  const html = renderToStaticMarkup(tree).replaceAll("&amp;", "&");
  const anchors = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, "")]);
  return { html, key: formKey(tree), href: (label: string) => anchors.find(([, text]) => text.trim() === label)?.[0],
    label: (target: string) => anchors.find(([href]) => href === target)?.[1] ?? "" };
}

test("same-name reorder links identify the correct SKU without carrying directory search", async () => {
  const plain = await screen("");
  const searched = await screen("?" + filters);
  for (const row of rows) {
    assert.ok(plain.label(url("/" + row.id)).includes(row.sku));
    assert.ok(searched.label(url("/" + row.id + "?category=milk")).includes(row.sku));
  }
  assert.notEqual(searched.key, (await screen("?category=milk")).key);
  assert.equal(searched.key, (await screen("?" + filters)).key);
});

test("movement paging and retry return to the exact item and list, never a supplied destination", async () => {
  const detail = "/b" + second;
  const older = "/b?movements=2&" + second.slice(1);
  const page = await screen(detail);
  assert.ok(page.html.includes("SKU OAT-02"));
  assert.equal(page.href("Inventory"), url(second));
  assert.equal(page.href("Older"), url(older));
  assert.equal((await screen(older)).href("Newer"), url(detail));
  const failure = await screen(older, "failed");
  assert.equal(failure.href("Inventory"), url(second));
  assert.equal(failure.href("Try again"), url(older));
  assert.equal((await screen("/a?stock=wrong&category=bad&search=a&search=b&page=9&return=//bad")).href("Inventory"), inventory);
});

test("stale pages offer a way back without changing filters", async () => {
  assert.equal((await screen(second, "empty")).href("First page"), url(first));
  assert.equal((await screen("/a?movements=7&" + filters)).href("Newest movements"), url("/a?category=milk"));
});

test("contact searches and their offsets stay in the inventory directory", async () => {
  const query = "?search=guest%2Bstock%40example.invalid&category=milk&stock=out&page=2";
  const list = await screen(query);
  assert.ok(list.label(url("/b" + first)).includes("OAT-02"));
  assert.equal((await screen(query, "empty")).href("First page"), url(query.replace("&page=2", "")));
  assert.equal((await screen(query, "unavailable")).href("Try again"), url(query));
  for (const legacy of [query, second + "&search=", second + "&search=a&search=b", second + "&search=%20"]) {
    const path = "/b" + legacy + "&movements=2&returnTo=//outside";
    const detail = await screen(path);
    assert.equal(detail.href("Inventory"), url(first));
    assert.equal(detail.href("Newer"), url("/b" + first));
    const failure = await screen(path, "failed");
    assert.equal(failure.href("Try again"), url("/b?movements=2&" + first.slice(1)));
    assert.equal(failure.href("Inventory"), url(first));
  }
});

test("only canonical directory pages survive direct detail entry", async () => {
  for (const query of [first + "&page=02", first + "&page=2&page=3", first + "&page=100000"]) {
    assert.equal((await screen("/b" + query)).href("Inventory"), url(first));
  }
  assert.equal((await screen("/b" + second + "&category=milk")).href("Inventory"), url("?stock=out"));
  assert.equal((await screen("/b" + second + "&stock=all")).href("Inventory"), url("?category=milk"));
});

test("a failed half of reorder is not an empty list or a partial success", async () => {
  const failure = await screen("?" + filters, "failed");
  assert.match(failure.html, /role="alert"/);
  assert.doesNotMatch(failure.html, /OAT-01|Nothing to reorder|No items match/);
  assert.match((await screen("", "empty")).html, /Nothing to reorder/);
  assert.doesNotMatch((await screen("?category=milk", "empty")).html, /Every item|role="alert"/);
});
