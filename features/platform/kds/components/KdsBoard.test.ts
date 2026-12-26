// A bar screen set to one station must never switch itself to another station's tickets, and a made drink must not count down to a pickup time that has gone.
// node --import tsx --test features/platform/kds/components/KdsBoard.test.ts
// Real board, tabs, ticket ages and command recovery. React's hooks run in memory; the router, session storage, helpers in
// lib/ and the server action are stand-ins, so no order is touched and there is no network, database or browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const jsx = (type: unknown, props: unknown) => ({ type, props });
/** Every element in document order, with function components called. */
const nodes = (n: any): any[] => Array.isArray(n) ? n.flatMap(nodes) : !n?.props ? [] : typeof n.type === 'function' ? nodes(n.type(n.props)) : [n, ...nodes(n.props.children)];
const text = (n: any): string => Array.isArray(n) ? n.map(text).join('') : n?.props ? text(typeof n.type === 'function' ? n.type(n.props) : n.props.children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '';

function hooks() {
  const slots: any[] = [];
  let index = 0, dirty = false, effects: Array<() => void> = [];
  const changed = (before: unknown[] | undefined, deps: unknown[]) => !before || deps.some((value, i) => !Object.is(value, before[i]));
  const React = {
    __esModule: true,
    useState(initial: any) {
      const slot = slots[index++] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slot.value, (next: any) => { const value = typeof next === 'function' ? next(slot.value) : next; if (!Object.is(value, slot.value)) { slot.value = value; dirty = true; } }];
    },
    useMemo(make: () => unknown, deps: unknown[]) {
      const slot = slots[index++] ??= {};
      if (changed(slot.deps, deps)) Object.assign(slot, { deps, value: make() });
      return slot.value;
    },
    useEffect(run: () => void | (() => void), deps: unknown[]) {
      const slot = slots[index++] ??= {};
      if (!changed(slot.deps, deps)) return;
      slot.deps = deps;
      effects.push(() => { slot.stop?.(); slot.stop = run(); });
    },
    useSyncExternalStore(subscribe: (listener: () => void) => () => void, snapshot: () => unknown) {
      React.useEffect(() => subscribe(() => { dirty = true; }), [subscribe]);
      return snapshot();
    },
  };
  /** Renders, runs due effects and repeats until settled, as React does before the next click. */
  const render = (component: () => any) => {
    for (let pass = 0; pass < 10; pass++) {
      index = 0; dirty = false; effects = [];
      const tree = nodes(component());
      effects.forEach(run => run());
      if (!dirty) return tree;
    }
    throw new Error('The board did not settle');
  };
  return { React, render };
}

const ticket = (name: string, station: string | null) => ({
  id: name, station, quantity: 1, itemNameSnapshot: name, barStatus: 'queued', queuedAt: new Date().toISOString(), nextAction: { status: 'preparing', label: 'Start' },
  order: { id: `order-${name}`, orderNumber: name, status: 'in_bar_queue', pickupName: 'Guest', promisedAt: null, isRush: false },
});

function bar() {
  const { React, render } = hooks(), clocks: Array<() => void> = [], sent: any[] = [], stored = new Map<string, string>(), router = { refresh() {} };
  const ports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'lucide-react': { Zap: 'svg' }, 'next/link': { __esModule: true, default: 'a' }, 'next/navigation': { useRouter: () => router },
    'lib/utils': { cn: () => '' }, 'lib/date-time': { formatStaffPickupTime: String },
    'features/platform/kds/actions/update-kds-item': { updateKdsItemAction: async (command: unknown) => { sent.push(command); return { success: false }; } },
  };
  const window = { setInterval: (run: () => void, every: number) => { if (every === 15000) clocks.push(run); return 0; }, clearInterval() {}, sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) } };
  const load = (relative: string): any => {
    const file = ['.tsx', '.ts'].map(extension => relative + extension).find(name => existsSync(name));
    assert.ok(file, `Missing ${relative}`);
    const { outputText, diagnostics } = ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    assert.equal(diagnostics?.length, 0, `${file} does not parse: ${ts.flattenDiagnosticMessageText(diagnostics?.[0]?.messageText, ' ')}`);
    const out = {};
    Function('exports', 'require', 'window', outputText)(out, (id: string) => {
      const local = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.posix.join(path.posix.dirname(file), id) : null;
      if (Object.hasOwn(ports, local ?? id)) return ports[local ?? id];
      assert.ok(local, `Unexpected import ${id}`);
      return load(local);
    }, window);
    return out;
  };
  const { KdsBoard } = load('features/platform/kds/components/KdsBoard');
  let props: any;
  const view = () => render(() => KdsBoard(props));
  const tabs = () => view().filter(n => n.type === 'button' && 'aria-pressed' in n.props);
  return {
    sent,
    /** What the board receives each time the queue is read. */
    queue(items: unknown[], extra: object = {}) {
      props = { items, activeCount: items.length, canManageOrders: true, storeTimezone: 'UTC', cursor: null, hasMore: false, recoveryScope: { actorId: 'staff', storeId: 'store' }, ...extra };
      view();
    },
    choose(label: string) { const tab = tabs().find(n => text(n).startsWith(label)); assert.ok(tab, `${label} tab`); tab.props.onClick(); },
    chosen: () => tabs().filter(n => n.props['aria-pressed']).map(n => text(n)),
    /** The board's own clock ticks. */
    tick: () => clocks.forEach(run => run()),
    /** The age and pickup lines at the top of each ticket. */
    times: () => view().filter(n => n.type === 'span' && n.props.title).map(n => text(n)).concat(view().filter(n => n.type === 'span' && n.props.className === 'text-xs tabular-nums text-muted-foreground').map(n => text(n))),
    tickets: () => view().filter(n => n.type === 'h3').map(n => text(n).replace('1× ', '')),
    stations: () => view().filter(n => n.type === 'h2' && String(n.props.id).startsWith('station-')).map(n => text(n)),
    messages: () => view().filter(n => n.props.role === 'status').map(n => text(n)),
    has: (type: string, label: string) => view().some(n => n.type === type && text(n) === label),
    start: async () => { const button = view().find(n => n.type === 'button' && text(n) === 'Start'); assert.equal(button.props.disabled, false); await button.props.onClick(); },
  };
}

test('finishing the chosen station\'s last ticket leaves its screen empty, not showing another station', () => {
  const board = bar();
  board.queue([ticket('Latte', 'espresso_bar'), ticket('Cold brew', 'cold_bar')]);
  board.choose('espresso bar');
  assert.deepEqual(board.tickets(), ['Latte']);
  board.queue([ticket('Cold brew', 'cold_bar')]);
  assert.deepEqual(board.tickets(), []);
  assert.deepEqual(board.chosen(), ['espresso bar0']);
  assert.deepEqual(board.messages(), ['No active items at this station. 1 at other stations.']);
});

test('the chosen station then shows its own next ticket, and All shows everything again', () => {
  const board = bar(), cold = ticket('Cold brew', 'cold_bar');
  board.queue([ticket('Latte', 'espresso_bar'), cold]);
  board.choose('espresso bar');
  board.queue([cold]);
  assert.deepEqual(board.tickets(), []);
  board.queue([cold, ticket('Mocha', 'espresso_bar')]);
  assert.deepEqual(board.tickets(), ['Mocha']);
  board.choose('All');
  assert.deepEqual(board.tickets(), ['Mocha', 'Cold brew']);
});

test('tickets with no station keep their own screen too', () => {
  const board = bar();
  board.queue([ticket('Gift box', null), ticket('Cold brew', 'cold_bar')]);
  board.choose('unassigned');
  board.queue([ticket('Cold brew', 'cold_bar')]);
  assert.deepEqual(board.tickets(), []);
  assert.deepEqual(board.chosen(), ['unassigned0']);
});

test('after the whole bar clears, new work elsewhere does not take over the chosen station', () => {
  const board = bar();
  board.queue([ticket('Latte', 'espresso_bar'), ticket('Cold brew', 'cold_bar')]);
  board.choose('espresso bar');
  board.queue([]);
  assert.deepEqual(board.messages(), ['Bar is clear.']);
  board.queue([ticket('Iced tea', 'cold_bar')]);
  assert.deepEqual(board.tickets(), []);
  board.choose('cold bar');
  assert.deepEqual(board.tickets(), ['Iced tea']);
});

test('when more pages exist, an empty station is only called empty on this page', () => {
  const board = bar();
  board.queue([ticket('Latte', 'espresso_bar'), ticket('Cold brew', 'cold_bar')]);
  board.choose('espresso bar');
  board.queue([ticket('Cold brew', 'cold_bar')], { activeCount: 130, hasMore: true, nextCursor: 'next' });
  assert.deepEqual(board.messages(), ['No active items at this station on this page. 1 at other stations.']);
  assert.ok(board.has('a', 'Next 100'));
});

test('with no station chosen, every busy station shows and empty ones do not', () => {
  const board = bar();
  board.queue([ticket('Latte', 'espresso_bar'), ticket('Cold brew', 'cold_bar')]);
  assert.deepEqual(board.stations(), ['espresso bar', 'cold bar']);
  assert.deepEqual(board.chosen(), ['All2']);
  board.queue([ticket('Cold brew', 'cold_bar')]);
  assert.deepEqual(board.stations(), ['cold bar']);
  assert.deepEqual(board.messages(), []);
});

test('Start on a chosen station sends that station\'s ticket once', async () => {
  const board = bar();
  board.queue([ticket('Latte', 'espresso_bar'), ticket('Cold brew', 'cold_bar')]);
  board.choose('cold bar');
  await board.start();
  assert.deepEqual(board.sent.map(({ idempotencyKey: _key, ...command }) => command), [{ orderItemId: 'Cold brew', expectedStatus: 'queued', status: 'preparing' }]);
});

test('a failed read is reported as unavailable, not as an empty station', () => {
  const board = bar();
  board.queue([ticket('Latte', 'espresso_bar'), ticket('Cold brew', 'cold_bar')]);
  board.choose('espresso bar');
  board.queue([], { loadUnavailable: true });
  assert.deepEqual(board.messages(), ['Kitchen queue unavailable. Refresh to try again.']);
});

const PICKUP = Date.parse('2026-06-10T15:00:00Z'), MINUTE = 60_000;
const drink = (barStatus: string, promisedAt: string | null = new Date(PICKUP).toISOString(), queuedAt: string | null = new Date(PICKUP - 10 * MINUTE).toISOString()) => {
  const base = ticket('Latte', 'espresso_bar');
  return { ...base, barStatus, queuedAt, order: { ...base.order, promisedAt } };
};
const at = (t: any, minutes: number) => { t.mock.timers.reset(); t.mock.timers.enable({ apis: ['Date'], now: PICKUP + minutes * MINUTE }); };

test('a made drink nobody has collected shows how long ago its pickup was, not a countdown', t => {
  for (const [minutes, times] of [[1, ['11m', 'Pickup 1m ago']], [40, ['50m', 'Pickup 40m ago']], [125, ['2h 15m', 'Pickup 2h 05m ago']]] as const) {
    at(t, minutes);
    const board = bar();
    board.queue([drink('ready')]);
    assert.deepEqual(board.times(), times);
  }
});

test('an open board moves from the countdown to the time since pickup as its clock ticks', t => {
  at(t, -2);
  const board = bar();
  board.queue([drink('ready')]);
  assert.deepEqual(board.times(), ['8m', 'Due in 2m']);
  at(t, 0); board.tick();
  assert.deepEqual(board.times(), ['10m', 'Due in 0m']);
  at(t, 3); board.tick();
  assert.deepEqual(board.times(), ['13m', 'Pickup 3m ago']);
  board.queue([]);
  assert.deepEqual(board.messages(), ['Bar is clear.']);
});

test('a made drink with no queue time still shows when its pickup was', t => {
  at(t, 40);
  const board = bar();
  board.queue([drink('ready', undefined, null)]);
  assert.deepEqual(board.times(), ['Pickup 40m ago']);
});

test('drinks still to make, future pickups and orders without a usable time read as before', t => {
  at(t, 40);
  const board = bar();
  for (const status of ['queued', 'preparing']) { board.queue([drink(status)]); assert.deepEqual(board.times(), ['Late 40m']); }
  for (const none of [null, 'not a date']) { board.queue([drink('ready', none)]); assert.deepEqual(board.times(), ['50m']); }
  at(t, -5); board.tick();
  for (const status of ['queued', 'preparing', 'ready']) { board.queue([drink(status)]); assert.deepEqual(board.times(), ['5m', 'Due in 5m']); }
});
