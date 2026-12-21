// node --test tests/menu-item-return.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fileName = 'features/storefront/screens/MenuItemPage.tsx';
const { outputText, diagnostics } = ts.transpileModule(require('node:fs').readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
assert.deepEqual(diagnostics, []);

async function links(result) {
  const modules = {
    'react/jsx-runtime': require('react/jsx-runtime'), 'next/link': { default: 'link' },
    '@/features/storefront/lib/data/menu': { getStorefrontMenuItem: async () => result },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, key => modules[key] || {});
  function walk(node) {
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node?.props) return [];
    return node.type === 'link' ? [node.props] : walk(node.props.children);
  }
  return walk(await out.MenuItemPage({ id: 'item-1' }));
}
for (const [name, id, barStation] of [['Espresso', 'coffee-1', 'bar'], ['Beans', 'retail-2', 'retail_shelf'], ['Café', 'a&b#c+?=/%', 'bar']]) {
  test(`Menu: ${name} points to the named category at the menu anchor`, async () => {
    const [back] = await links({ kind: 'found', item: { category: { name, id }, barStation } });
    assert.equal(back.children.at(-1), `Menu: ${name}`);
    const url = new URL(back.href, 'https://example.org');
    assert.equal(url.pathname, '/');
    assert.equal(url.hash, '#menu');
    assert.deepEqual([...url.searchParams], [['category', id]]);
  });
}
test('no category retains the full menu', async () => {
  const [back] = await links({ kind: 'found', item: { category: null } });
  assert.equal(back.href, '/#menu');
  assert.equal(back.children.at(-1), 'Menu');
});
test('no category name retains the generic Menu destination', async () => {
  const [back] = await links({ kind: 'found', item: { category: { id: 'x', name: '' } } });
  assert.equal(back.href, '/#menu');
});
test('unavailable detail still offers the full menu', async () => {
  const [back] = await links({ kind: 'unavailable' });
  assert.equal(back.href, '/#menu');
});
