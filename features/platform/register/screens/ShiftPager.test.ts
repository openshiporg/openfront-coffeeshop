// Render the shift detail route with synthetic reads; no operations are loaded.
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
const keys = ["movements", "receipts", "payments", "refunds"];
const lists = ["cashMovements", "posOrders", "payments", "refunds"];
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  breadcrumbs[2].href && React.createElement("a", { href: breadcrumbs[2].href }, breadcrumbs[2].label), header, children);

async function screen(page: number, total: number | null, size: number) {
  const suffix = "/a?" + keys.map(k => k + "Page=" + page).join("&");
  const records = Array.from({ length: size }, (_, i) => ({ id: String(i), movementNumber: "M", receiptNumber: "R" }));
  const { pathname, searchParams } = new URL(directory + suffix, "https://register.invalid");
  const id = pathname.slice(directory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "@/features/dashboard/actions/auth": { getAuthenticatedUser: async () => ({ success: true, data: { authenticatedItem: { role: { canManageOrders: true } } } }) },
    "@/features/dashboard/lib/keystoneClient": { keystoneClient: async (query: string) => {
      assert.match(query, /CoffeeRegisterShiftDetail/);
      return { success: true, data: { registerShift: { id, shiftNumber: "Shift A", status: "closed" },
        ...Object.fromEntries(keys.map(key => [key + "Count", total])),
        ...Object.fromEntries(lists.map(key => [key, records])),
      } };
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
  const route = load(path.resolve("app/dashboard/(admin)/platform/register", "[id]/page")).default;
  const query = Object.fromEntries(Array.from(searchParams.keys(), key => {
    const values = searchParams.getAll(key);
    return [key, values.length > 1 ? values : values[0]];
  }));
  const entry = await route({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) });
  const tree = await entry.type(entry.props);
  const html = renderToStaticMarkup(tree).replaceAll("&amp;", "&");
  return [...html.matchAll(/<nav [^>]*aria-label="[^"]+ pages"[^>]*><span[^>]*>([^<]+)<\/span>/g)].map(m => m[1]);
}

test("all four pagers omit stale or contradictory denominators", async () => {
  for (const [page, total, size] of [[12, 201, 0], [2, 50, 24], [3, 51, 2], [3, 50, 1], [2, 52, 0]]) {
    assert.deepEqual(await screen(page, total, size), keys.map(() => `Page ${page}`));
  }
});

test("first, middle and last pages retain consistent counts", async () => {
  for (const [page, total, size, pages] of [[1, 26, 25, 2], [2, 51, 25, 3], [2, 50, 25, 2], [2, 26, 1, 2]]) {
    assert.deepEqual(await screen(page, total, size), keys.map(() => `${page}/${pages}`));
  }
});

test("missing and single-page totals do not create pagers", async () => {
  for (const total of [null, 0, 25]) assert.deepEqual(await screen(3, total, 0), []);
});
