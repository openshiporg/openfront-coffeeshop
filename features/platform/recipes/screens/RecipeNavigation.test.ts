// Render both recipe routes with synthetic reads; no recipe actions are loaded.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const local = createRequire(path.resolve("package.json"));
const directory = "/dashboard/platform/recipes";
const filters = "status=draft";
const first = "?" + filters;
const second = first + "&page=2";
const rows = ["a", "b", "c"].map(id => ({ id, name: "Blend", status: "draft", active: false,
  menuItem: { id: "m" + id, name: id === "a" ? "Hot" : "Iced" }, yieldQuantity: id === "c" ? "2" : "1", yieldUnit: "serving" }));
const blank = () => null;
const link = ({ href, children }: any) => React.createElement("a", { href }, children);
const frame = ({ breadcrumbs, header, children }: any) => React.createElement("main", null,
  React.createElement("a", { href: breadcrumbs[2].href }, breadcrumbs[2].label), header, children);

async function screen(suffix: string, mode = "normal") {
  const { pathname, searchParams } = new URL(directory + suffix, "https://recipes.invalid");
  const id = pathname.slice(directory.length + 1);
  const ports: Record<string, any> = {
    "next/link": { __esModule: true, default: link },
    "next/navigation": { useSearchParams: () => searchParams, notFound: () => assert.fail("unexpected missing item") },
    "@/features/dashboard/components/PageContainer": { PageContainer: frame },
    "../components/RecipeFormSheet": { RecipeFormSheet: blank },
    "../components/IngredientsPanel": { IngredientsPanel: blank },
    "../components/RecipeStatusActions": { RecipeStatusActions: blank },
    "@/features/dashboard/lib/keystoneClient": { keystoneClient: async () => mode === "failed" ? { success: false } : {
      success: true, data: { recipe: rows.find(row => row.id === id), storeSettings: [], ingredients: [], prepBatches: [],
        recipes: mode === "empty" ? [] : rows, filteredCount: mode === "empty" ? 0 : 27 },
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
  const page = load(path.resolve("app/dashboard/(admin)/platform/recipes", id ? "[id]/page" : "page")).default;
  const entry = await page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(Object.fromEntries(searchParams)) });
  const tree = await entry.type(entry.props);
  const html = renderToStaticMarkup(tree).replaceAll("&amp;", "&");
  const links = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, "").trim()]);
  return { html, targets: (label: string) => links.filter(([, text]) => text === label).map(([href]) => href) };
}

test("same-name links describe the existing menu item, status and yield and target the right recipe", async () => {
  const list = await screen(second);
  for (const [id, description] of [["a", "Hot · Draft · Yield 1 serving"], ["b", "Iced · Draft · Yield 1 serving"], ["c", "Iced · Draft · Yield 2 servings"]]) {
    assert.deepEqual(list.targets("Blend · " + description), [directory + "/" + id + second]);
  }
});

test("directory context survives detail and retry without carrying a search or its page", async () => {
  const list = await screen(second + "&search=Blend");
  assert.deepEqual(list.targets("Blend · Hot · Draft · Yield 1 serving"), [directory + "/a" + first]);
  for (const status of ["active", "draft", "archived", "all"]) {
    const context = status === "all" ? "?page=2" : "?status=" + status + "&page=2";
    const detail = "/b" + context;
    assert.deepEqual((await screen(detail)).targets("Recipes"), [directory + context]);
    const failure = await screen(detail, "failed");
    assert.match(failure.html, /role="alert"/);
    assert.deepEqual(failure.targets("Try again"), [directory + detail]);
    assert.deepEqual(failure.targets("Recipes"), [directory + context]);
  }
  assert.deepEqual((await screen("/a" + second + "&search=x", "failed")).targets("Try again"), [directory + "/a" + first]);
});

test("direct links and malformed context keep a safe directory target", async () => {
  for (const query of ["", "?status=active&status=draft&page=2", "?status=bad&page=2", "?page=2bad", "?page=3&page=4", "?page=10001", "?return=//other"]) {
    assert.deepEqual((await screen("/a" + query)).targets("Recipes"), [directory]);
  }
});

test("empty later pages link back to matching results; failure is not empty", async () => {
  const failed = await screen(second, "failed");
  assert.match(failed.html, /role="alert"/);
  assert.deepEqual(failed.targets("Try again"), [directory + second]);
  assert.doesNotMatch(failed.html, /No more recipes/);
  assert.match((await screen(first, "empty")).html, /No draft recipes/);
  assert.deepEqual((await screen(second, "empty")).targets("First page"), [directory + first]);
  assert.deepEqual((await screen(second + "&search=Blend", "empty")).targets("First page"), [directory + "?search=Blend&status=draft"]);
});
