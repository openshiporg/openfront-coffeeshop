// Render the Orders route and screen without a database or any command handlers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import ts from 'typescript';

function load(file: string, ports: Record<string, unknown>) {
  const out: any = {};
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  Function('exports', 'require', js)(out, (id: string) => {
    if (id === 'react/jsx-runtime') return require(id);
    assert.ok(Object.hasOwn(ports, id), id);
    return ports[id];
  });
  return out;
}
const folder = 'features/platform/orders/';
const types = load(folder + 'types.ts', {});
const empty = () => null;
const elements = (node: any): any[] => Array.isArray(node) ? node.flatMap(elements) :
  React.isValidElement<any>(node) ? [node, ...elements(node.props.children)] : [];
async function render(query: string, success = true) {
  const queue = { tickets: [], summary: {}, capabilities: {} };
  const screen = load(folder + 'screens/OrderListPage.tsx', {
    'next/link': { default: 'a', __esModule: true }, 'lucide-react': { Search: empty },
    '@/components/ui/alert': { Alert: 'aside', AlertTitle: 'h2', AlertDescription: 'div' },
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/input': { Input: 'input' },
    '@/features/dashboard/components/PageContainer': { PageContainer: 'main' },
    '@/features/dashboard/lib/keystoneClient': { keystoneClient: async () => ({ success, data: { getCoffeeOrderQueue: queue } }) },
    '@/features/platform/components/PlatformPage': { PlatformSection: 'section', PlatformEmpty: 'p', PlatformHeader: 'header' },
    '@/features/platform/components/StatusTitle': { StatusDot: empty },
    '../components/FilterSelect': { FilterSelect: 'select' }, '../components/PickupClock': {},
    '../components/OrderQueueAutoRefresh': { OrderQueueAutoRefresh: empty }, '../components/OrderStatusActions': {}, '@/lib/date-time': {},
  });
  const route = load('app/dashboard/(admin)/platform/orders/page.tsx', {
    '@/features/platform/orders/screens/OrderListPage': screen, '@/features/platform/orders/types': types,
  });
  const page = await route.default({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) });
  const nodes = elements(await page.type(page.props));
  const statusSelect = nodes.find(n => n.props.id === 'order-status');
  return {
    form: nodes.find(n => n.type === 'form').key,
    status: statusSelect.props.defaultValue,
    options: elements(statusSelect.props.children).map(n => ({
      value: n.props.value, disabled: Boolean(n.props.disabled), label: React.Children.toArray(n.props.children).join(''),
    })),
    history: nodes.find(n => n.props.id === 'order-history-heading')?.props.title,
    messages: nodes.map(n => n.props.children).filter(v => typeof v === 'string'),
  };
}

test('legacy Orders filters expose the submitted status without offering incompatible choices', async () => {
  for (const [tab, status, label] of [['history', 'ready', 'Ready (not in History)'], ['active', 'completed', 'Completed (not in Active)']]) {
    for (const success of [true, false]) {
      const view = await render('tab=' + tab + '&status=' + status, success);
      assert.equal(view.status, status);
      assert.deepEqual(view.options.filter(o => o.disabled), [{ value: status, disabled: true, label }]);
      const normal = await render('tab=' + tab, success);
      assert.deepEqual(view.options.filter(o => !o.disabled), normal.options);
      assert.ok(normal.options.some(o => o.value === 'all' && !o.disabled));
      assert.ok(!normal.options.some(o => o.value === status));
      const today = await render('tab=today&status=' + status, success);
      assert.ok(today.options.some(o => o.value === status && !o.disabled));
    }
  }
});

test('uncontrolled filters remount for each applied change but not a refresh', async () => {
  const query = 'search=Ann&status=ready&fulfillment=pickup';
  const before = await render(query);
  assert.equal((await render(query)).form, before.form);
  for (const change of ['search=Anna', 'status=all', 'fulfillment=all', 'tab=today']) {
    assert.notEqual((await render(query + '&' + change)).form, before.form, change);
  }
  assert.notEqual((await render('tab=history')).form, (await render('tab=history&fulfillment=pickup')).form);
});

test('Today groups by placement, not completion; an empty subset is not an empty day', async () => {
  assert.equal((await render('tab=today&historyCursor=older')).history, 'Finished orders placed today');
  assert.equal((await render('tab=history&historyCursor=older')).history, 'History');
  for (const query of ['tab=today&status=completed', 'fulfillment=pickup', 'tab=history&status=cancelled']) {
    assert.ok((await render(query)).messages.includes('No orders match these filters.'));
  }
  assert.ok((await render('tab=today')).messages.includes('No orders today.'));
  assert.ok((await render('tab=today', false)).messages.includes('Unable to load orders'));
});

test('a Register search only describes the current queue, not whether the order exists', async () => {
  const query = 'search=C-1042';
  for (const [suffix, expected] of [
    ['', 'No matches in Active. Check History for finished orders.'],
    ['&tab=today', 'No matches in Today.'],
    ['&tab=history', 'No matches in History.'],
  ]) {
    const { messages } = await render(query + suffix);
    assert.ok(messages.includes(expected));
    assert.ok(!messages.some(message => message.includes('C-1042')));
    assert.ok(!(await render(query + suffix, false)).messages.includes(expected));
  }
  assert.ok(!(await render(query + '&tab=history&historyCursor=older')).messages.includes('No matches in History.'));
});
