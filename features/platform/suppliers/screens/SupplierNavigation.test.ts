// Exercise both route wrappers and screens. Supplier reads are inert and no stock command is loaded.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const local = createRequire(path.resolve("package.json"));
const directory = "/dashboard/platform/suppliers";
const url = (suffix: string) => directory + suffix;
const first = "?status=active";
const searched = "?search=buyer%2Bprivate%40example.invalid&status=active&page=2";
const second = first + "&page=2";
const supplier = (id: string, website: string) => ({ id, name: "Bean & Co", status: "active", website });
const rows = [supplier("a", "https://north.example.test/private?hidden=yes"), supplier("b", "south.example.test"),
  ...["not a URL", "", "orders@contact.example.test", "https://./", "https://bad..host/",
    "https://operator:private@host.example.test/path", "//host.example.test", "http://-bad.example.test",
    "http://bad-.example.test", "127.0.0.1", "javascript:alert(1)", "data:text/plain,abc", "host%2eexample.test",
    "a_b.example.test", "user:pass@host.test", "http://localhost", "https://host.test:bad", "xn--foo.test",
  ].map((site, i) => supplier("invalid" + i, site))];
const blank = () => null;
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  React.createElement("a", { href: breadcrumbs[1].href }, breadcrumbs[1].label), header, children);

async function screen(suffix: string, mode = "normal") {
  const { pathname, searchParams } = new URL(url(suffix), "https://inventory.invalid");
  const id = pathname.slice(directory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "../components/SupplierDrawer": { SupplierDrawer: blank },
    "../components/SupplierStatusActions": { SupplierStatusActions: blank },
    "@/features/platform/inventory/components/PurchasingLists": {},
    "../actions/suppliers": {
      loadSupplierList: async () => mode === "failed" ? { success: false } : { success: true, data: {
        suppliers: mode === "empty" ? [] : rows, counts: { all: 4, active: 4, paused: 0, archived: 0 },
      } },
      loadSupplierDetail: async (key: string) => mode === "failed" ? { success: false } : { success: true, data: {
        supplier: rows.find(row => row.id === key), poCounts: { all: 26, received: 26 }, purchaseOrders: [], lots: [], items: [],
      } },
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
  const page = load(path.resolve("app/dashboard/(admin)/platform/suppliers", id ? "[id]/page" : "page")).default;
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

test("same-name links show only the website host and keep the directory filters", async () => {
  const list = await screen(first);
  assert.equal(list.label(url("/a" + first)), "Bean & Co north.example.test");
  assert.equal(list.label(url("/b" + first)), "Bean & Co south.example.test");
  for (const { id } of rows.slice(2)) assert.equal(list.label(url("/" + id + first)), "Bean & Co");
  assert.equal(list.key, (await screen(first)).key);
  assert.notEqual(list.key, (await screen(searched)).key);
  assert.ok((await screen(second)).label(url("/b" + second)).includes("south.example.test"));
});

test("search text and its offset never travel to detail, history or retry", async () => {
  const list = await screen(searched);
  assert.ok(list.label(url("/b" + first)).includes("south.example.test"));
  assert.equal((await screen(searched, "failed")).href("Retry without search"), url(first));
  const legacy = "/b" + searched + "&po=received&poPage=2";
  const history = await screen(legacy);
  assert.equal(history.href("Suppliers"), url(first));
  assert.equal(history.href("Newer"), url("/b?po=received&status=active"));
  assert.equal((await screen(legacy, "failed")).href("Try again"), url("/b?po=received&poPage=2&status=active"));
  assert.equal((await screen("/b?status=paused&status=active&page=2")).href("Suppliers"), directory);
  assert.equal((await screen("/b?status=active&page=2&page=4")).href("Suppliers"), url(first));
});

test("the breadcrumb, tabs, pagination and retry keep separate list and detail filters", async () => {
  const detail = "/b" + second;
  const older = "/b?po=received&poPage=2&" + second.slice(1);
  const page = await screen(detail);
  assert.equal(page.href("Suppliers"), url(second));
  assert.match(page.html, /empty or unavailable/);
  assert.match(page.label(url("/b?po=received&" + second.slice(1))), /^Received/);
  const history = await screen(older);
  assert.equal(history.href("Newer"), url("/b?po=received&" + second.slice(1)));
  assert.equal(history.href("Suppliers"), url(second));
  const failure = await screen(older, "failed");
  assert.equal(failure.href("Try again"), url(older));
  assert.equal(failure.href("Suppliers"), url(second));
  assert.equal((await screen("/a?search=x&search=y&status=no&page=-1&return=//bad")).href("Suppliers"), directory);
});

test("out-of-range pages recover to the first matching page", async () => {
  assert.equal((await screen(second, "empty")).href("First page"), url(first));
  const stale = await screen("/b?po=received&poPage=7&" + second.slice(1));
  assert.equal(stale.href("First page"), url("/b?po=received&" + second.slice(1)));
  assert.doesNotMatch(stale.html, /7 \/ 2/);
});

test("a failed directory is not empty, and an empty status is not an empty directory", async () => {
  const failed = await screen(second, "failed");
  assert.match(failed.html, /role="alert"/);
  assert.equal(failed.href("Try again"), url(second));
  assert.doesNotMatch(failed.html, /No more suppliers/);
  assert.match((await screen("", "empty")).html, /No suppliers\./);
  assert.match((await screen("?status=paused", "empty")).html, /No suppliers with this status/);
});
