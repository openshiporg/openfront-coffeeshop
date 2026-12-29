// Render the Analytics route with inert reports. Check the identity of the uncontrolled
// date form across navigations, not just its initial HTML.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactNode } from "react";
import { loadCoffeeReports } from "../lib/reportResponse";
import * as businessDate from "../lib/businessDate";

const local = createRequire(path.resolve("package.json"));
const blank = () => null;
const children = ({ children }: { children: ReactNode }) => children;
const ports: Record<string, unknown> = {
  "next/link": { __esModule: true, default: "a" }, "lucide-react": {},
  "@/components/ui/button": { Button: children }, "@/components/ui/input": {}, "@/components/ui/label": { Label: "label" },
  "@/features/dashboard/components/PageContainer": { PageContainer: children },
  "@/features/platform/components/PillTabs": { PillTrack: children, PillLink: blank },
  "@/features/platform/components/PlatformPage": { PlatformHeader: blank, PlatformEmpty: children,
    PlatformSection: ({ title, children }: { title: string; children: ReactNode }) => createElement("section", null, title, children) },
  "@/lib/utils": {}, "@/lib/date-time": {}, "@/features/platform/components/StatusTitle": {},
  "@/features/platform/components/PlatformDateTime": { PlatformDateInput: blank },
  "../lib/businessDate": businessDate, "../lib/reportResponse": { loadCoffeeReports },
};
function load(file: string) {
  const js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const out: any = {};
  Function("exports", "require", js)(out, (id: string) => ports[id] ?? local(id));
  return out;
}
const range = { period: "custom", startDate: "2031-03-11", endDate: "2031-03-15", lowStockPage: "0" };
async function screen(changes = {}, fail = false) {
  const searchParams = { ...range, ...changes };
  const reads: any[] = [];
  ports["@/features/dashboard/lib/keystoneClient"] = { keystoneClient: async (_: string, v: any) => {
    reads.push(v);
    return fail ? { success: false } : { success: true, data: { getCoffeeReports: {
      period: { ...v, timezone: "UTC", timezoneConfigured: true }, storeTimezone: "UTC",
      sales: null, collections: null, loyalty: null,
      lowStock: { page: v.lowStockPage, totalCount: 0, pageSize: 10, items: [] },
    } } };
  } };
  ports["@/features/platform/reports/screens/CafeReportsPage"] = load("features/platform/reports/screens/CafeReportsPage.tsx");
  const route = load("app/dashboard/(admin)/platform/reports/page.tsx").default;
  const entry = route({ searchParams: Promise.resolve(searchParams) });
  const tree = await entry.type(entry.props);
  function form(node: any): any {
    if (Array.isArray(node)) return node.map(form).find(Boolean);
    if (!node?.props) return undefined;
    if (node.type === "form") return node;
    if (typeof node.type === "function") return form(node.type(node.props));
    return form(node.props.children);
  }
  const field = form(tree);
  assert.equal(field.type, "form");
  return { key: field.key, html: renderToStaticMarkup(tree), reads };
}

test("applied custom dates and stock page reset stale date controls; refresh does not", async () => {
  const current = await screen();
  assert.equal(current.key, (await screen()).key);
  for (const change of [{ startDate: "2031-03-10" }, { endDate: "2031-03-16" }, { lowStockPage: "1" }]) {
    assert.notEqual(current.key, (await screen(change)).key);
  }
  assert.match(current.html, /2031-03-11 to 2031-03-15/);
  assert.equal(current.reads.length, 2);
});

test("historical reports identify stock as current; failed reports are not empty", async () => {
  const current = await screen();
  assert.match(current.html, /Low stock now/);
  assert.match(current.html, /Nothing low on stock/);
  const failed = await screen({ lowStockPage: "2" }, true);
  assert.match(failed.html, /role="alert"/);
  assert.match(failed.html, /period=custom&amp;startDate=2031-03-11&amp;endDate=2031-03-15&amp;lowStockPage=2/);
  assert.doesNotMatch(failed.html, /Nothing low on stock/);
  assert.equal((await screen({ endDate: "2031-03-01" })).reads.length, 0);
});
