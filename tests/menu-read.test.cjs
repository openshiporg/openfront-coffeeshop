// node --test tests/menu-read.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fileName = 'features/storefront/lib/data/menu.ts';
const { outputText, diagnostics } = ts.transpileModule(require('node:fs').readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
assert.deepEqual(diagnostics.map(d => d.code), []);
function reads(response) {
  const modules = {
    react: { cache: fn => fn },
    '@/features/dashboard/lib/keystoneClient': { keystoneClient: async () => response },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, key => modules[key]);
  return out;
}
const menu = value => reads({ success: true, data: { getCoffeeMenu: value } });
const unavailable = { kind: 'unavailable' };
const item = { id: 'latte', name: 'Latte', price: 350, available: true, featured: false, popular: false, temperatureOptions: [], dietaryFlags: [], modifiers: [] };
test('a null data envelope reaches the menu retry state instead of throwing', async () => {
  assert.deepEqual(await reads({ success: true, data: null }).getStorefrontMenu(), unavailable);
});
test('a missing data envelope reaches the item retry state instead of throwing', async () => {
  assert.deepEqual(await reads({ success: true }).getStorefrontMenuItem(item.id), unavailable);
});
test('unidentified rows cannot reach the menu board', async () => {
  for (const bad of [null, {}, { name: 'Tea' }, { id: 'tea' }]) {
    assert.deepEqual(await menu({ categories: [], items: [item, bad] }).getStorefrontMenu(), unavailable);
    assert.deepEqual(await menu({ categories: [bad], items: [] }).fetchStorefrontMenuPage({ after: 'next' }), unavailable);
  }
});
test('a mismatched or malformed detail is neither found nor a confirmed 404', async () => {
  for (const bad of [undefined, false, {}, { ...item, id: 'other' }, { ...item, name: null }]) {
    assert.deepEqual(await menu({ item: bad }).getStorefrontMenuItem(item.id), unavailable);
  }
});
test('explicit missing item and empty menu retain distinct successful outcomes', async () => {
  assert.deepEqual(await menu({ item: null }).getStorefrontMenuItem(item.id), { kind: 'not-found' });
  assert.deepEqual(await menu({ categories: [], items: [] }).getStorefrontMenu(), { kind: 'ok', categories: [], items: [], nextCursor: null, hasUncategorized: false });
});
test('valid items and menu results pass through unchanged', async () => {
  const data = { categories: [{ id: 'drinks', name: 'Drinks', active: true, sortOrder: 0 }], items: [item], nextCursor: 'more', hasUncategorized: true };
  assert.deepEqual(await menu(data).getStorefrontMenu(), { kind: 'ok', ...data });
  assert.deepEqual(await menu({ item }).getStorefrontMenuItem(item.id), { kind: 'found', item });
});
test('client errors do not expose diagnostics', async () => {
  const api = reads({ success: false, error: 'internal diagnostic' });
  assert.deepEqual(await api.getStorefrontMenu(), unavailable);
  assert.deepEqual(await api.getStorefrontMenuItem(item.id), unavailable);
});
