import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import { Children, isValidElement, type ReactNode } from "react";
import * as view from "../lib/registerView";

// Inspect the actual server-rendered form element; keys aren't present in HTML.
const local = createRequire(path.resolve("package.json"));
const fileName = "features/platform/register/screens/RegisterListPage.tsx";
const js = ts.transpileModule(readFileSync(fileName, "utf8"), { fileName, compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const ports: Record<string, unknown> = {
  "../lib/registerView": view,
  "@/features/dashboard/actions/auth": { getAuthenticatedUser: async () => ({ success: false }) },
  "@/features/dashboard/lib/keystoneClient": { keystoneClient: async () => ({ success: true, data: {} }) },
};
const screen = {} as { RegisterListPage(props: { state: view.RegisterListState }): Promise<ReactNode> };
Function("exports", "require", js)(screen, (key: string) => ports[key] ?? (key === "react/jsx-runtime" ? local(key) : {}));

async function identity(params: Record<string, string | undefined>) {
  const tree = await screen.RegisterListPage({ state: view.parseRegisterListState(params) });
  const keys: (string | null)[] = [];
  function visit(node: ReactNode) {
    Children.forEach(node, child => {
      if (!isValidElement<{ children?: ReactNode; role?: string; method?: string }>(child)) return;
      if (child.type === "form" && child.props.role === "search") {
        assert.equal(child.props.method, "get");
        keys.push(child.key);
      } else visit(child.props.children);
    });
  }
  visit(tree);
  assert.equal(keys.length, 1);
  return keys[0];
}

const closed = { status: "closed", range: "7d" };
const payments = { view: "payments", method: "card", paymentStatus: "captured", search: "alpha" };

test("shift status and date changes each replace stale uncontrolled selections", async () => {
  const initial = await identity(closed);
  assert.notEqual(initial, await identity({ ...closed, status: "open" }));
  assert.notEqual(initial, await identity({ ...closed, range: "today" }));
  assert.notEqual(await identity({ status: "open", range: "today" }), await identity({}));
});

test("switching tabs, applying payment filters and clearing search reset the form", async () => {
  assert.notEqual(await identity({}), await identity({ view: "payments" }));
  const initial = await identity(payments);
  for (const change of [{ method: "cash" }, { paymentStatus: "refunded" }, { search: "beta" }, { search: "" }, { range: "30d" }]) {
    assert.notEqual(initial, await identity({ ...payments, ...change }));
  }
});

test("refresh, paging and inactive filters preserve the draft", async () => {
  for (const state of [closed, payments]) {
    const initial = await identity(state);
    assert.equal(initial, await identity({ ...state }));
    assert.equal(initial, await identity({ ...state, page: "2" }));
  }
  assert.equal(await identity(closed), await identity({ ...closed, search: "unused", method: "cash" }));
  assert.equal(await identity(payments), await identity({ ...payments, status: "closed", search: " alpha " }));
});

test("search identity preserves distinct UTF-16 values at the parser boundary", async () => {
  const prefix = "x".repeat(59);
  const keys = new Set<string | null>();
  for (const suffix of ["\u{1D11E}", "\u{20000}", "\uFFFD"]) {
    const search = prefix + suffix;
    const params = { ...payments, search };
    const applied = view.parseRegisterListState(params).search;
    assert.equal(applied, prefix + suffix[0]);
    const key = await identity(params);
    assert.equal(key, await identity({ ...params, search: search + "ignored", page: "2" }));
    keys.add(key);
  }
  assert.equal(keys.size, 3);
});
