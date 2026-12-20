// node --import tsx --test features/storefront/components/MenuBoard.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ts = createRequire(process.cwd() + '/package.json')('typescript');
const source = readFileSync('features/storefront/components/MenuBoard.tsx', 'utf8');
const compiled = ts.transpileModule(source, { fileName: 'MenuBoard.tsx', reportDiagnostics: true,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } });
assert.deepEqual(compiled.diagnostics, []);
const items = (...ids: string[]) => ids.map(id => ({ id, name: id }));
const page = (...ids: string[]) => ({ kind: 'ok', items: items(...ids), nextCursor: null });
const props = (search: string, categoryId = 'drinks') => ({ search, categoryId, items: items(search), nextCursor: search+'-next', categories: [], hasUncategorized: false });
const nodes = (n: any): any[] => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n,...nodes(n.props.children)] : [];

// Run the board only; rows, quick-add and cart operations are never invoked.
function board() {
  const state: any[] = [], effects: Array<() => void> = [];
  const jobs: Array<{ input: unknown; resolve: (value: unknown) => void; reject: (reason: Error) => void }> = [];
  let index = 0, dirty = false;
  const react = {
    useState(initial: any) {
      const k = index++;
      if (!(k in state)) state[k] = typeof initial === 'function' ? initial() : initial;
      return [state[k], (fn: any) => {
        const next = typeof fn === 'function' ? fn(state[k]) : fn;
        if (next !== state[k]) dirty = true;
        state[k] = next;
      }];
    },
    useRef(current: unknown) { const k = index++; return state[k] ??= {current}; },
    useEffect(fn: () => void, deps: unknown[]) {
      const k = index++;
      if (!state[k] || deps.some((v,i) => v !== state[k][i])) {
        state[k] = deps; effects.push(fn);
      }
    },
  };
  const jsx = (type: unknown, props: unknown, key: unknown) => ({type,props,key});
  const modules: Record<string,unknown> = {
    react, 'react/jsx-runtime': {jsx,jsxs:jsx,Fragment:'fragment'}, 'next/link':{}, 'lucide-react':{},
    '@/features/storefront/lib/format':{}, './StorefrontMedia':{}, './MenuQuickAdd':{},
    '@/features/storefront/lib/data/menuActions': {
      loadMoreStorefrontMenu: (input: unknown) => new Promise((resolve,reject) => jobs.push({input,resolve,reject})),
    },
  };
  const out: any = {};
  Function('exports','require',compiled.outputText)(out,(name: string) => {
    assert.ok(Object.hasOwn(modules,name),name);return modules[name];
  });
  function render(input: ReturnType<typeof props>, flush = true, depth = 0): any {
    assert.ok(depth < 5); index = 0; dirty = false;
    const all = nodes(out.MenuBoard(input));
    if (flush) effects.splice(0).forEach(fn => fn());
    if (dirty) return render(input,flush,depth+1);
    const button = all.find(n=>n.type==='button' && n.props.type==='button');
    return { ids:all.filter(n=>n.props.item).map(n=>n.props.item.id), error:all.some(n=>n.props.role==='alert'),
      load:button?.props.onClick, busy:button?.props.disabled, search:all.find(n=>n.props.id==='menu-search') };
  }
  return {jobs,render};
}
for (const filter of ['search','category']) test(filter+' change releases the previous page and uses the new cursor', async()=>{
  const b=board(), a=props('tea'), next=filter==='search'?props('iced'):props('tea','retail');
  const old=b.render(a).load();assert.equal(b.render(a).busy,true);
  const fresh=b.render(next);assert.equal(fresh.busy,false);
  const request=fresh.load();assert.deepEqual(b.jobs[1].input,{search:next.search,categoryId:next.categoryId,after:next.nextCursor});
  b.jobs[0].resolve(page('old'));await old;assert.equal(b.render(next).busy,true);
  b.jobs[1].resolve(page('new'));await request;assert.deepEqual(b.render(next).ids,[next.search,'new']);
});
test('the new heading never renders rows from the previous search before effects',()=>{
  const b=board();b.render(props('tea'));assert.deepEqual(b.render(props('iced'),false).ids,['iced']);
});
for(const result of ['success','unavailable','throw']) test('A to B to A ignores late '+result,async()=>{
  const b=board(), a=props('tea');const old=b.render(a).load();b.render(props('iced'));b.render(a);
  if(result==='throw')b.jobs[0].reject(Error('offline'));else b.jobs[0].resolve(result==='success'?page('old'):{kind:'unavailable'});
  await old;const now=b.render(a);assert.deepEqual(now.ids,['tea']);assert.equal(now.error,false);assert.equal(now.busy,false);
});
test('first-page replacement under identical filters rejects a stale append',async()=>{
  const b=board(), a=props('tea'), fresh={...a,items:items('fresh')};const old=b.render(a).load();b.render(fresh);
  b.jobs[0].resolve(page('old'));await old;assert.deepEqual(b.render(fresh).ids,['fresh']);
});
test('current page failure retains the cursor and allows explicit retry',async()=>{
  const b=board(), a=props('tea');const first=b.render(a).load();b.jobs[0].reject(Error('offline'));await first;
  const retry=b.render(a);assert.equal(retry.error,true);assert.equal(retry.busy,false);
  const second=retry.load();assert.deepEqual(b.jobs[1].input,b.jobs[0].input);
  b.jobs[1].resolve(page('tea','new'));await second;const done=b.render(a);
  assert.deepEqual(done.ids,['tea','new']);assert.equal(done.load,undefined);assert.equal(done.error,false);
});
test('changed search resets the uncontrolled field, stable search keeps its identity',()=>{
  const b=board(), a=props('tea');const first=b.render(a).search;
  assert.equal(b.render(a).search.key,first.key);const cleared=b.render(props('')).search;
  assert.notEqual(cleared.key,first.key);assert.equal(cleared.props.defaultValue,'');
});
