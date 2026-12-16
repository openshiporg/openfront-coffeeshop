const ts=require('typescript'),assert=require('node:assert/strict'),vm=require('node:vm')
const fs=require('node:fs'),path=require('node:path')
const locations={
  "transport": "features/storefront/lib/data/orders.ts",
  "hours": "features/storefront/lib/hours.ts",
  "unit": "features/storefront/lib/hours.test.ts",
  "quote": "features/lib/pickup-quote.ts",
  "cart": "features/storefront/lib/cart/pickup.ts",
  "picker": "features/storefront/components/PickupTimePicker.tsx",
  "checkout": "features/storefront/components/CheckoutClient.tsx",
  "availability": "features/keystone/mutations/coffeeAvailability.ts",
  "error": "features/keystone/lib/cafeCustomerError.ts",
  "server": "features/keystone/mutations/createCafePickupOrder.ts",
  "query": "features/keystone/mutations/coffeeBoundaryQueries.ts",
  "bar": "features/storefront/components/PickupBar.tsx",
  "sdl": "features/keystone/mutations/index.ts",
  "schema": "schema.graphql"
}
const c=Object.fromEntries(Object.entries(locations).map(([k,p])=>[k,fs.readFileSync(path.resolve(__dirname,'..',p),'utf8')]))
const test=require('node:test')
let now=0
class Clock extends Date {constructor(...args){super(...(args.length?args:[now]))}static now(){return now}}
const at=s=>now=Date.parse('2026-'+s+'Z')
const lines=(s,a,z=a)=>s.split('\n').slice(a-1,z).join('\n')
function load(s,imports={},globals={},tsx=false){
 const out={},r=ts.transpileModule(s,{fileName:tsx?'source.tsx':'source.ts',reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
 assert.equal(r.diagnostics.length,0)
 vm.compileFunction(r.outputText,['exports','require','Date',...Object.keys(globals)])(out,k=>{assert.ok(Object.hasOwn(imports,k),k);return imports[k]},Clock,...Object.values(globals));return out
}
const q=load(c.quote),hours=load(c.hours,{'@/features/lib/pickup-quote':q})
const err=load(c.error,{graphql:{GraphQLError:class extends Error{}}})
const avail=load(c.availability,{'../../lib/pickup-quote':q,'../lib/cafeCustomerError':err})
function units(label,s,imports){let count=0;load(s,{...imports,'node:assert/strict':assert,'node:test':(name,fn)=>{assert.equal(fn(),undefined);count++}});console.log(label,'helper tests',count)}
units('coffee',c.unit,{'../../lib/pickup-quote':q,'./hours':hours})
const zone='America/Denver',weeklyHours=q.DAY_NAMES.map(day=>({day,open:'00:00',close:'23:59',closed:false}))
const settings={weeklyHours,timezone:zone,pickupLeadTimeMinutes:12}
const React={useMemo:fn=>fn(),useRef:()=>({}),useState:x=>[typeof x==='function'?x():x,()=>{}],useEffect:()=>{}}
const cg={...q,...avail,...err,...hours,React,PICKUP_STEP_MINUTES:Number(c.cart.match(/PICKUP_STEP_MINUTES = (\d+)/)[1])}
const estimate=load('export function estimate(store){const serviceWindowSets=[["all_day"]],earliestPickupMinutes=cafeEarliestPickupMinutes(store.pickupLeadTimeMinutes,[null]);let estimatedPickupMinutes;'+lines(c.query,684,686)+';return {estimatedPickupMinutes}}',{},cg).estimate
function part(source,start,end){const i=source.indexOf(start),j=source.indexOf(end,i+1);assert.ok(i>=0&&j>i,start);return source.slice(i,j)}
const uiSource=part(c.checkout,'const pickupMinutes =','function updateQuantity')
const request=part(c.checkout,'pickupName: customerName.trim(),','specialInstructions: notes.trim()')
const preflight=part(c.checkout,'if (frozen || !lines.length','const storage = sessionStore()')
const ui=load('export function view(quote,quotedAt,hours,pickupChoice){const frozen=false,quotePending=false;'+uiSource+
 ';return {slots,chosenSlot,submit(){const lines=[1],customerName="",setError=()=>{},setQuoteRetry=()=>{};'+preflight+';return {'+request+'}}}}',{},cg).view
const picker=load((c.picker.includes('function clock(')?part(c.picker,'function clock(', '/** "Eastern Time"'):'')+
 'export function pick(slots,value,timeZone,React){const requireChoice=false;'+part(c.picker,c.picker.includes('const [minute,')?'const [minute,':'const groups =','const earliest =')+'return label}',{},{...cg,clock:hours.pickupClock}).pick
const check=load('export function validate(args,settings,wait=()=>{},serviceWindows=["all_day"]){const orderSource="online",fulfillmentType="pickup",isStaff=false,normalizedItems=[{menuItem:{prepTimeMinutes:null,serviceWindows}}];'+
 part(c.server,c.server.includes('if (args.requestedPickupAt != null')?'if (args.requestedPickupAt != null':'if (args.requestedPickupMinutes != null &&','const clientKey =')+
 part(c.server,c.server.includes('const exact =')?'const exact =':'let leadMinutes =','if (fulfillmentType === "pickup")')+
 ';wait();'+(c.server.includes('requireCurrentSlot(minimumLead); //')?part(c.server,'requireCurrentSlot(minimumLead); //','const order = await tx.cafeOrder.create('):'')+'\nreturn promisedAt}',{},cg).validate
const ms=s=>Date.parse('2026-'+s+'Z')
function choose(start,time){at(start);const quote=estimate(settings);return ui(quote,now,settings,time?ms(time):null)}
test('elapsed explicit choice across midnight cannot become tomorrow',()=>{
 const choice=choose('03-08T06:15','03-08T06:45');assert.equal(+choice.chosenSlot,ms('03-08T06:45'))
 at('03-08T06:59');assert.equal(choice.submit(),undefined)
})
test('requoted missing choice does not default to ASAP',()=>{
 const choice=choose('03-08T07:01','03-08T06:45');assert.equal(choice.submit(),undefined)
})
test('minute rollover in transit preserves the selected instant, including replay serialization',()=>{
 const choice=choose('03-08T08:20','03-08T09:00');at('03-08T08:20:59');const args=JSON.parse(JSON.stringify(choice.submit()));at('03-08T08:21:01');assert.equal(+check(args,settings),ms('03-08T09:00'))
})
test('lead expired during validation or while waiting requires reselection',()=>{
 const args=choose('03-08T08:20','03-08T09:00').submit();at('03-08T08:48');assert.equal(+check(args,settings),ms('03-08T09:00'))
 assert.throws(()=>check(args,settings,()=>at('03-08T08:49')),/Choose a new pickup time/)
 assert.throws(()=>check(args,settings),/Choose a new pickup time/)
})
test('fall-back choices show distinct labels and retain distinct server instants',()=>{
 const a=choose('11-01T06:30','11-01T07:15'),b=choose('11-01T06:30','11-01T08:15')
 for(const choice of [a,b])assert.equal(+check(choice.submit(),settings),+choice.chosenSlot)
 assert.notEqual(picker(a.slots,a.chosenSlot,zone,React),picker(b.slots,b.chosenSlot,zone,React))
 assert.notEqual(hours.formatPickupTime(a.chosenSlot,zone),hours.formatPickupTime(b.chosenSlot,zone))
})
test('same slot array relabels after store midnight on clock tick',()=>{
 const choice=choose('03-08T06:50','03-08T07:15');let deps,cache,tick,minute
 const hooks={...React,useState:init=>[minute??=init(),v=>minute=v],useEffect:fn=>fn(),useMemo:(fn,args)=>{if(!deps||args.some((v,i)=>v!==deps[i]))cache=fn();deps=args;return cache}}
 const render=()=>picker(choice.slots,choice.chosenSlot,zone,hooks)
 const saved=global.window
 try{global.window={setInterval:fn=>{tick=fn},addEventListener:()=>{}};assert.match(render(),/Tomorrow/);at('03-08T07:01');tick?.();assert.match(render(),/Today/)}finally{global.window=saved}
})
test('ASAP still computes from server now, not quote time',()=>{
 const args=choose('03-08T08:30').submit();assert.equal(args.requestedPickupAt,undefined);assert.equal(args.requestedPickupMinutes,undefined);at('03-08T09:01');assert.equal(+check(args,settings),ms('03-08T09:13'))
})
test('hours, item windows and legacy relative requests still enforced',()=>{
 const args=choose('03-08T08:20','03-08T09:00').submit()
 assert.throws(()=>check(args,{...settings,weeklyHours:weeklyHours.map(h=>({...h,open:'04:00'}))}),/closed/)
 assert.throws(()=>check(args,settings,()=>{},['morning']),/served/)
 assert.equal(+check({requestedPickupMinutes:15},settings),ms('03-08T08:35'))
})
test('reject malformed, mixed, past and outside-horizon exact values',()=>{
 at('03-08T08:20');for(const requestedPickupAt of ['bad','2026-03-08T09:00:01.000Z','2026-03-08T07:00:00.000Z','2026-03-11T09:00:00.000Z'])assert.throws(()=>check({requestedPickupAt},settings),/Choose a new pickup time/)
 assert.throws(()=>check({requestedPickupMinutes:40,requestedPickupAt:'2026-03-08T09:00:00.000Z'},settings),/Choose a new pickup time/)
})
test('transport, schema and request identity carry the same optional instant',()=>{
 assert.match(c.transport,/\$requestedPickupAt: String/);assert.ok(c.transport.includes('requestedPickupAt: $requestedPickupAt'))
 assert.ok(c.sdl.includes('requestedPickupAt: String'));assert.ok(c.schema.includes('requestedPickupAt: String'))
 assert.ok(c.server.includes('...(args.requestedPickupAt != null ? { requestedPickupAt: args.requestedPickupAt } : {})'))
 assert.ok(c.server.indexOf('return existing.id;')<c.server.indexOf('const exact ='))
})
test('elapsed saved tab choice survives checkout load for reselection',()=>{
 at('03-08T07:01');const raw=String(ms('03-08T06:45'))
 const cart=load(c.cart,{react:React,'@/features/storefront/lib/hours':hours,'./storage':{}},{window:{sessionStorage:{getItem:()=>raw}}})
 assert.equal(cart.loadPickupChoice(),null);assert.equal(cart.loadPickupChoice(true),Number(raw));assert.ok(c.checkout.includes('setPickupChoiceState(loadPickupChoice(true))'))
})
test('still-valid explicit time across midnight is preserved',()=>{
 const choice=choose('03-08T06:40','03-08T07:30');at('03-08T07:01');const args=choice.submit();at('03-08T07:02');assert.equal(+check(args,settings),ms('03-08T07:30'))
})

// Actual picker option callbacks; React and the popover are inert. No submit action runs.
const jsx=(type,props)=>({type,props})
const component=load(c.picker,{react:React,'react/jsx-runtime':{jsx,jsxs:jsx},'lucide-react':{},'@radix-ui/react-popover':{},'@/features/storefront/lib/hours':hours},{},true).PickupTimePicker
function options(slots,value,onChange,requireChoice=false){
 const tree=component({slots,value,timeZone:zone,onChange,requireChoice})
 const visit=n=>Array.isArray(n)?n.flatMap(visit):!n?.props?[]:[...(n.props.role==='option'?[n.props]:[]),...visit(n.props.children)]
 return visit(tree)
}
test('ASAP and the first scheduled time are separate clickable options',()=>{
 const first=choose('03-08T08:30').slots[0],changes=[]
 const rows=options([first],null,t=>changes.push(t));assert.equal(rows.length,2)
 assert.deepEqual(rows.map(x=>x['aria-selected']),[true,false]);rows[1].onClick();rows[0].onClick()
 assert.deepEqual(changes,[+first,null]);assert.deepEqual(options([first],first,()=>{}).map(x=>x['aria-selected']),[false,true])
 assert.deepEqual(options([first],null,()=>{},true).map(x=>x['aria-selected']),[false,false])
 assert.ok(c.checkout.includes('!attempt && slots.length > 0'))
})
test('first scheduled minute remains absolute, then fails instead of becoming ASAP',()=>{
 const first=choose('03-08T08:30').slots[0]
 const picked=ui(estimate(settings),now,settings,+first)
 const args=picked.submit();assert.equal(args.requestedPickupAt,first.toISOString());assert.equal(+check(args,settings),+first)
 at('03-08T08:31');assert.throws(()=>check(args,settings),/Choose a new pickup time/)
 at('03-08T08:43');assert.equal(picked.submit(),undefined)
})
test('home picker preserves first choice with seconds on the device clock',()=>{
 at('03-08T08:30:35');let value=null,slotsState={ready:false,slots:[]},raw=null
 const hooks={...React,useState:x=>x===null?[value,v=>value=v]:[slotsState,v=>slotsState=v],useEffect:f=>f(),useCallback:f=>f}
 const storage={getItem:()=>raw,setItem:(_,v)=>raw=v,removeItem:()=>raw=null}
 const win={sessionStorage:storage,setInterval:()=>0,addEventListener:()=>{},dispatchEvent:()=>{}}
 const cart=load(c.cart,{react:hooks,'@/features/storefront/lib/hours':hours,'./storage':{loadCartLines:()=>[]}},{window:win})
 cart.usePickupSlots(settings);const picker=cart.usePickupSlots(settings);const first=picker.slots[0];assert.equal(+first%60000,0)
 picker.choose(+first);assert.equal(cart.loadPickupChoice(),+first);cart.usePickupSlots(settings);assert.equal(+cart.usePickupSlots(settings).chosen,+first)
 picker.choose(null);assert.equal(cart.loadPickupChoice(),null)
})
test('checkout selection handler stores the first clock and only explicit ASAP clears it',()=>{
 const first=choose('03-08T08:30').slots[0];let state,stored
 const fn=load('export function handler(slots){'+part(c.checkout,'const setPickupChoice =','const chosenSlot =')+'return setPickupChoice}',{},
  {setPickupChoiceState:x=>state=x,savePickupChoice:x=>stored=x,setError:()=>{},React:{useCallback:f=>f}}).handler([first])
 fn(+first);assert.equal(state,+first);assert.equal(stored,+first);fn(null);assert.equal(state,null);assert.equal(stored,null)
 assert.ok(!c.checkout.includes('time === slots[0]'))
})
function saved(request,timeZone=zone){
 const render=load('export '+part(c.checkout,'function savedPickupTiming','type StoreHours ='),{}).savedPickupTiming
 const status=part(c.checkout,'<p className="sf-pickup-time"','</p>')
 assert.match(status,/attempt \? savedPickupTiming\(attempt.request, hours\?\.timezone\)/)
 return render(request,timeZone)
}
test('uncertain scheduled request displays saved date and offset even after a day change',()=>{
 const request=choose('11-01T06:30','11-01T07:15').submit();const copy=JSON.parse(JSON.stringify(request));at('11-03T18:00')
 const text=saved(copy);assert.match(text,/Nov 1, 2026/);assert.match(text,/1:15 AM GMT-6/)
 assert.match(saved({requestedPickupAt:'2026-11-01T08:15:00.000Z'}),/1:15 AM GMT-7/)
 assert.match(saved(copy,null),/2026-11-01T07:15:00.000Z/);assert.deepEqual(copy,request)
})
test('uncertain ASAP and legacy delay never display a live estimate',()=>{
 assert.equal(saved({}),'Requested pickup: ASAP');assert.equal(saved({requestedPickupMinutes:30}),'Requested pickup delay: 30 min')
 assert.equal(saved({requestedPickupAt:'bad'}),'Requested pickup time unavailable')
})
test('stale choice absent after quote refresh requires deliberate reselection',()=>{
 const stale=choose('03-08T08:30').slots[0];at('03-08T08:31');const quote=estimate(settings)
 const fresh=ui(quote,now,settings,+stale);assert.equal(fresh.chosenSlot,null);assert.equal(fresh.submit(),undefined)
 assert.ok(c.checkout.includes('pending || needsChoice}'));assert.ok(c.checkout.includes('requireChoice={needsChoice}'))
})
test('retry stays explicit and uses the stored body; no live picker during uncertainty',()=>{
 assert.ok(c.checkout.includes('!attempt && slots.length > 0'))
 assert.equal((c.checkout.match(/send\(attempt\)/g)||[]).length,1)
 assert.ok(c.checkout.includes('onClick={() => void send(attempt)}'))
 assert.ok(c.checkout.includes('createCafePickupOrder({ ...current.request, idempotencyKey: current.idempotencyKey, receiptKey: current.receiptKey })'))
})
