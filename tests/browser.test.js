// Приложение целиком в браузере. Нужен пакет playwright с Chromium.
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),http=require('http'),fs=require('fs'),path=require('path');
const backend=require('./backend.js');let chromium;try{({chromium}=require('playwright'))}catch(_){}
const opt={skip:!chromium&&'playwright не установлен',concurrency:true},root=path.join(__dirname,'..'),EX='https://script.google.com/macros/s/abc/exec';
let browser,server,URL,swSuffix='';
if(chromium){
before(async()=>{
 server=http.createServer((q,r)=>{
  const f=q.url.split('?')[0].slice(1)||'index.html',types={html:'text/html',js:'text/javascript',png:'image/png',webmanifest:'application/json'};
  if(!/^[\w.-]+$/.test(f)||!fs.existsSync(path.join(root,f))){r.writeHead(404);return r.end()}
  let body=fs.readFileSync(path.join(root,f));
  if(f==='sw.js'&&swSuffix)body=body.toString().replace(/key=prefix\+'\w+'/,"key=prefix+'"+swSuffix+"'");
  r.writeHead(200,{'content-type':types[f.split('.').pop()]+';charset=utf-8'});r.end(body);
 });
 await new Promise(r=>server.listen(0,r));URL='http://localhost:'+server.address().port+'/index.html';
 browser=await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
});
after(async()=>{await browser.close();server.close()});
}
async function device(b,context){
 context??=await browser.newContext({viewport:{width:400,height:850}});
 const p=await context.newPage();p.setDefaultTimeout(8000);p.online=true;p.answer=true;p.asked=[];p.errors=[];
 p.on('pageerror',e=>p.errors.push(e.message));p.on('dialog',d=>{p.asked.push(d.message());p.answer?d.accept():d.dismiss()});
 await p.route('https://script.google.com/**',r=>p.online?r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:b.raw(r.request().postData())}):r.abort());
 return p;
}
async function connect(p,url=EX){await p.fill('#endpoint',url);await p.fill('#password','x');await p.click('#saveBtn');await p.waitForFunction('cache.connected&&!$("dialog").open&&!syncing')}
async function start(b=backend()){const p=await device(b);await p.goto(URL);await connect(p);await idle(p);return p}
const idle=p=>p.waitForFunction('!needFull&&!syncing&&!sendable().length');
const closed=p=>p.waitForFunction('!$("dialog").open');
async function say(p,t){await p.fill('#tx',t);await p.click('#send');await p.click('#dialog[open] #saveBtn');await closed(p)}
const addDish=(p,left)=>p.evaluate(l=>commit({id:idNew(),dish:{id:'dish-1',name:'Суп',total:1000,at:stamp(),parts:[{name:'Куриная грудка',pid:'2',g:500,kcal:165,p:31,f:3.6,c:0}]}}),left);

test('приложение',opt,async t=>{
 const T=(name,fn)=>t.test(name,fn);
 await Promise.all([
 T('запись еды и веса доходит до таблицы',async()=>{
  const b=backend(),p=await start(b);await say(p,'банан 150 г, рис варёный 200');await p.evaluate('commit({id:idNew(),weight:{id:idNew(),kg:80.4,at:stamp()}})');await idle(p);
  assert.equal(b.T.Log.length,3);assert.equal(b.T.Weight[1][1],80.4);assert.deepEqual(p.errors,[]);
 }),
 T('еда без сети не конфликтует с правкой продукта на другом устройстве',async()=>{
  const b=backend(),a=await start(b),c=await start(b);a.online=false;await say(a,'рис варёный 200 г');
  await c.evaluate('commit(productEdit(db.products[2],true,null,{...db.products[2],kcal:120},null,true))');await idle(c);
  a.online=true;await a.evaluate('sync(true)');await idle(a);
  assert.equal(await a.evaluate('failed.size'),0);assert.equal(b.T.Log[1][3],240);
 }),
 T('спорная правка откладывается, дневник работает дальше',async()=>{
  const b=backend(),a=await start(b),c=await start(b),edit=k=>`commit(productEdit(db.products[2],true,null,{...db.products[2],kcal:${k}},null,true))`;
  a.online=false;await a.evaluate(edit(111));await c.evaluate(edit(120));await idle(c);a.online=true;await a.evaluate('sync(true)');await idle(a);
  assert.equal(await a.evaluate('failed.size'),1);assert.match(await a.innerText('#net'),/Отложено · 1/);
  await say(a,'банан 100 г');await idle(a);assert.equal(b.T.Log.length,2);assert.equal(b.T.Products[3][3],120);
  await a.click('#net');assert.match(await a.innerText('#dialog'),/Продукт · Рис варёный/);await a.click('[data-skip]');await a.waitForFunction('!cache.ops.length&&!failed.size');
 }),
 T('ручные правки таблицы видны после запуска и не застревают',async()=>{
  const b=backend(),p=await start(b);b.T.Products[1][3]=95;b.T.Products.push(['','Кефир','',50,3,2,4,'','']);
  await p.reload();await idle(p);assert.equal(await p.evaluate('db.products[0].kcal'),95);assert.equal(await p.evaluate('db.products.length'),4);
  b.T.Products[1][3]=97;await p.evaluate('commit(productEdit(db.products[0],true,null,{...db.products[0],unit:100},null,true))');
  await p.waitForFunction('failed.size===1');await say(p,'банан 100 г');await idle(p);assert.equal(b.T.Log[1][3],97);
 }),
 T('адрес скрипта меняется с сохранением очереди',async()=>{
  const b=backend(),p=await start(b);p.online=false;await say(p,'банан 100 г');b.props.TRACKER_V2=b.props.TRACKER_V2.replace('src','new');p.online=true;
  await p.evaluate('clearTimeout(pendingTimer);connect(false)');p.answer=false;await p.fill('#endpoint',EX.replace('abc','def'));await p.fill('#password','x');await p.click('#saveBtn');await p.waitForFunction('$("loginError").textContent');
  assert.equal(await p.evaluate('cache.ops.length'),1);p.answer=true;await connect(p,EX.replace('abc','def'));await idle(p);
  assert.equal(b.T.Log.length,2);assert.match(await p.evaluate('creds.url'),/def/);
 }),
 T('две вкладки сохраняют по очереди',async()=>{
  const b=backend(),a=await start(b),c=await device(b,a.context());await c.goto(URL);await idle(c);
  await say(a,'банан 100 г');await say(c,'банан 50 г');await say(a,'банан 70 г');await idle(a);await idle(c);
  await a.waitForFunction('db.log.length===3');await c.waitForFunction('db.log.length===3');assert.equal(b.T.Log.length,4);
 }),
 T('двойное нажатие на микрофон создаёт одну запись',async()=>{
  const p=await start();await p.context().grantPermissions(['microphone']);
  await p.evaluate(`window.S=[];const g=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async o=>{await new Promise(r=>setTimeout(r,200));const s=await g(o);S.push(s);return s};recognize=async()=>{};$('mic').click();$('mic').click()`);
  await p.waitForFunction('recorder');await p.waitForTimeout(300);await p.click('#mic');await p.waitForFunction('!recorder');
  assert.deepEqual(await p.evaluate('S.map(s=>s.getTracks()[0].readyState)'),['ended']);
  // Уход из окна ингредиентов останавливает запись.
  await p.evaluate(`startDraft([],true);picker();$('extraMic').click()`);await p.waitForFunction('recorder?.state==="recording"');await p.click('#back');await p.waitForFunction('!recorder');
  assert.equal(await p.evaluate('S.every(s=>s.getTracks()[0].readyState==="ended")'),true);
 }),
 T('введённое блюдо не теряется при случайном закрытии',async()=>{
  const p=await start();await p.evaluate(`startDraft([],true)`);await p.fill('#recipeName','Рагу');p.answer=false;
  for(let i=1;i<4;i++){await p.keyboard.press('Escape');await p.waitForFunction('$("dialog").open&&$("recipeName")?.value==="Рагу"');await p.waitForTimeout(80);assert.equal(p.asked.length,i)}
  p.answer=true;await p.click('#dismiss');await p.waitForFunction('!draft');assert.equal(p.asked.length,4);
  await p.evaluate(`startDraft([],true)`);await p.click('#dismiss');await p.waitForFunction('!draft');assert.equal(p.asked.length,4);
 }),
 T('блюдо можно исправить, выброшенный остаток не возвращается',async()=>{
  const b=backend(),p=await start(b);await addDish(p);await p.evaluate(`commit({id:idNew(),add:[{id:'e.0',pid:'dish-1',g:200,at:stamp()}]})`);
  await p.evaluate(`dishForm(by(db.dishes,'dish-1'))`);await p.click('#editDish');assert.equal(await p.inputValue('#g0'),'500');
  await p.fill('#recipeName','Бульон');await p.fill('#yield','100');assert.equal(await p.isDisabled('#saveBtn'),true);await p.fill('#yield','500');
  assert.match(await p.innerText('#running'),/Останется 300 г[\s\S]*— 1/);await p.click('#saveBtn');await closed(p);await idle(p);
  assert.deepEqual(p.asked,[]);assert.equal(b.T.Dishes[1][1],'Бульон');assert.equal(b.T.Dishes[1][4],300);assert.equal(b.T.Log[1][3],330);
  await p.evaluate(`dishForm(by(db.dishes,'dish-1'))`);await p.fill('#left','0');await p.click('#adjust');await closed(p);
  await p.evaluate(`commit({id:idNew(),entry:{id:'e.0',g:150,before:version(by(db.log,'e.0'))}})`);assert.equal(await p.evaluate('activeDishes().length'),0);
 }),
 T('удалённый из базы ингредиент остаётся в блюде и не возвращается в базу',async()=>{
  const b=backend(),p=await start(b);await addDish(p);await p.evaluate(`commit({id:idNew(),remove:{id:'2',before:version(by(db.products,'2'))}})`);
  await p.evaluate(`editDish(by(db.dishes,'dish-1'))`);await p.fill('#g0','400');await p.click('#saveBtn');await closed(p);await idle(p);
  assert.equal(await p.evaluate('db.products.length'),2);assert.equal(await p.evaluate(`by(db.dishes,'dish-1').parts[0].g`),400);
 }),
 T('неверную оценку ИИ можно поправить в окне записи',async()=>{
  const b=backend();b.props.DEEPSEEK_API_KEY='k';
  b.ai.deepseek=[{product_id:'1',name:'банан',quantity:1,unit:'шт'},{name:'масло',quantity:10,unit:'г',estimate:{name:'Масло',kcal:900,p:0,f:100.5,c:0}}];
  const p=await start(b);await p.fill('#tx','что-то сложное');await p.click('#send');await p.waitForSelector('#food1');
  assert.match(await p.innerText('#toast'),/DeepSeek/);assert.equal(await p.isDisabled('#saveBtn'),true);
  await p.click('[data-nut="1"]');await p.click('#resetN');assert.equal(await p.isDisabled('#saveBtn'),true);
  await p.click('[data-nut="1"]');await p.fill('#tmpf','100');await p.click('#applyN');await p.click('#saveBtn');await closed(p);await idle(p);
  assert.equal(b.T.Log.length,3);assert.equal(b.T.Products[4][5],100);
 }),
 T('алкоголь: компактный график без нормы, подробности в окне',async()=>{
  const b=backend();b.T.Products.push(['9','Пиво светлое','',43,.5,0,3.6,'','']);const p=await start(b);await say(p,'пиво светлое 500 мл');
  await p.evaluate(`commit({id:idNew(),add:[{id:idNew(),pid:'9',g:1500,at:shift(today(),-1)+'T20:00:00'},{id:idNew(),pid:'1',g:100,at:shift(today(),-2)+'T20:00:00'}]})`);
  await p.click('#stats');assert.equal(await p.locator('[data-metric]').count(),4);assert.equal(await p.locator('#extraCards [data-extra]').count(),0);
  await p.click('[data-drink]');await p.fill('#nabv','5');await p.click('#saveBtn');await closed(p);await idle(p);
  assert.equal(b.T.Products[4][9],5);assert.match(await p.innerText('[data-extra="4"]'),/Алкоголь[\s\S]*78,9 г/);assert.equal(await p.locator('#alcoholHint').count(),0);
  for(const period of [7,14,30,90,0]){
   await p.click('[data-period="'+period+'"]');assert.match(await p.innerText('[data-extra="4"]'),/78,9 г/);
   await p.click('[data-extra="4"]');assert.match(await p.innerText('#x-statSummary'),/^78,9 г/);assert.doesNotMatch(await p.innerText('#dialog'),/не больше|ориентир/i);
   assert.match(await p.innerText('#x-frequency'),/Дни без алкоголя\s*1 из 2/);assert.equal(await p.locator('#dialog .excessValue').count(),0);
   await p.click('#x-rules');await p.click('#backToChart');await p.click('#x-openPoint');
   if(period===90||period===0&&await p.isVisible('#groupDays'))await p.click('#groupDays [data-open]:last-child');
   else{await p.click('#backToChart');await p.click('#x-stepBack');assert.match(await p.innerText('#x-openPoint'),/59,2 г/);await p.click('#x-openPoint');assert.match(await p.innerText('#dialog'),/Спирт 59,2 г/)}
   await p.click('#dismiss');await closed(p);
  }
  await p.click('#settings');assert.doesNotMatch(await p.innerText('#dialog'),/Алкоголь/);assert.deepEqual(p.errors,[]);
 }),
 T('сахар, клетчатка и переработка считаются по продуктам и ингредиентам блюда',async()=>{
  const b=backend();b.T.Products.push(['9','Колбаса','',300,12,28,0,'','','',1,0,'ультра']);b.T.Products[1].splice(9,4,'',0,2.6,'простое');
  const p=await start(b);
  // Блюдо: 500 г колбасы (1500 ккал) и 500 г банана (445 ккал) на 1000 г.
  await p.evaluate(`commit({id:idNew(),dish:{id:'dish-1',name:'Смесь',total:1000,at:stamp(),parts:[{name:'Колбаса',pid:'9',g:500,kcal:300,p:12,f:28,c:0},{name:'Банан',pid:'1',g:500,kcal:89,p:1.1,f:.3,c:22.8}]}})`);
  await p.evaluate(`commit({id:idNew(),add:[{id:idNew(),pid:'dish-1',g:400,at:shift(today(),-1)+'T20:00:00'},{id:idNew(),pid:'2',g:300,at:shift(today(),-2)+'T20:00:00'}]})`);await idle(p);
  const day=n=>p.evaluate(n=>{const d=dates.get(shift(today(),n));return [d.sugar,d.fiber,d.ultra]},n);
  assert.deepEqual(await day(-1),[2,5.2,77]);assert.deepEqual(await day(-2),[null,null,null]);
  await p.click('#stats');assert.equal(await p.locator('#extraCards [data-extra]').count(),3);assert.match(await p.innerText('[data-extra="6"]'),/77%[\s\S]*Нет данных для 39% калорий/);
  await p.click('[data-extra="6"]');assert.match(await p.innerText('.levelKey'),/Простое 23%[\s\S]*Ультра 77%/);await p.click('#x-openPoint');assert.match(await p.innerText('#dialog'),/Ультрапереработанного 77%/);await p.click('#dismiss');await closed(p);
  await p.click('#settings');await p.click('#scoreOpen');await p.fill('#set_fiber','30');await p.click('#saveBtn');await closed(p);await idle(p);assert.equal(JSON.parse(b.props.TRACKER_PREFS).fiber,30);
  await p.click('[data-extra="7"]');assert.match(await p.innerText('#x-statSummary'),/Не меньше 30 г/);await p.click('#dismiss');await closed(p);
  await p.click('#prod');await p.click('[data-product="2"]');await p.click('.level [data-level="1"]');await p.fill('#nsugar','0');await p.fill('#nfiber','0');await p.click('#saveBtn');await closed(p);await idle(p);
  assert.deepEqual([...b.T.Products[2]].slice(10,13),[0,0,'простое']);assert.deepEqual(await day(-2),[0,0,0]);assert.deepEqual(p.errors,[]);
 }),
 T('оценка дня считается по настройкам, алкоголь её снижает',async()=>{
  const b=backend(),p=await start(b);
  const score=(x,prefs={})=>p.evaluate(([x,prefs])=>{const was=db.prefs;db.prefs=prefs;try{const s=scoreOf({kcal:1900,p:110,ultra:10,sugar:30,fiber:25,alc:0,...x});return s.total}finally{db.prefs=was}},[x,prefs]);
  for(const [x,want,prefs] of [[{},100],[{kcal:1500},100],[{kcal:2000},100],[{kcal:1499},80],[{kcal:2001},80],[{p:109},80],[{ultra:21},80],[{sugar:51},80],[{fiber:24},80],[{kcal:900},40],
   [{alc:15},70],[{alc:20,fiber:10},52],[{alc:200},20],[{ultra:null,sugar:null,fiber:null},100],[{fiber:10},100,{fiber:10}],[{alc:20},100,{alcFree:20}],[{fiber:0},89,{ptKcal:100}],[{fiber:0},100,{ptFiber:0}],[{sugar:30},80,{sugar:25}]])
   assert.equal(await score(x,prefs),want,JSON.stringify([x,prefs]));
  const states=(x,live)=>p.evaluate(([x,live])=>scoreOf({kcal:1900,p:110,ultra:10,sugar:30,fiber:25,alc:0,...x},live).parts.map(x=>x.state).join(' '),[x,live]);
  assert.equal(await states({},true),'ok ok ok ok ok ok');assert.equal(await states({kcal:1200,p:50,fiber:5},true),'wait wait wait ok ok ok');assert.equal(await states({kcal:1200,p:50,fiber:5},false),'bad bad bad ok ok ok');
  assert.equal(await states({kcal:2100,sugar:60,ultra:30,alc:10},true),'bad ok ok bad bad bad');assert.equal(await states({kcal:300,ultra:80,sugar:60},true),'wait ok ok wait bad ok');assert.equal(await states({kcal:300,ultra:80},false),'bad ok ok bad wait ok');assert.equal(await states({fiber:null,sugar:null},true),'ok ok none ok none ok');
  assert.doesNotMatch(await p.innerText('#scoreCard'),/Пока|идёт|Набрать|Избегать|Мало/);assert.equal(await p.locator('#scoreCard .bar').count(),3);assert.match(await p.innerText('#scoreCard .avoid'),/Без алкоголя/);
  await say(p,'банан 150 г');await p.click('#scoreMore');assert.match(await p.innerText('#dialog'),/Мало данных о продуктах/);await p.click('#scoreRules');
  await p.fill('#set_kcalMin','120');await p.click('#saveBtn');assert.match(await p.innerText('#scoreError'),/Нижняя граница/);
  await p.fill('#set_kcalMin','5');await p.fill('#set_ptProtein','0');await p.click('#saveBtn');await closed(p);await idle(p);
  assert.deepEqual(JSON.parse(b.props.TRACKER_PREFS),{kcalMin:5,ptProtein:0});assert.match(await p.innerText('#scoreCard'),/100/);
  await p.click('#stats');for(const period of [7,14,30,90,0]){await p.click('[data-period="'+period+'"]');assert.equal(await p.locator('[data-extra="8"] linearGradient').count(),period===7||period===14?0:1);await p.click('[data-extra="8"]');await p.click('#x-rules');await p.click('#backToChart');await p.click('#x-openPoint');await p.click('#dismiss');await closed(p)}
  const mini=await p.innerHTML('#extraCards');await p.click('#trends [data-metric="1"]');assert.match(await p.innerText('#statSummary'),/Цель 110/);assert.equal(await p.innerHTML('#extraCards'),mini);
  await p.click('#settings');await p.click('#scoreOpen');await p.click('#scoreDefault');await p.click('#saveBtn');await closed(p);await idle(p);assert.equal(JSON.parse(b.props.TRACKER_PREFS).kcalMin,75);assert.deepEqual(p.errors,[]);
 }),
 T('график под свайпом показывает оценку и её условия',async()=>{
  const b=backend(),p=await start(b),title=()=>p.innerText('#title'),open=()=>p.evaluate(()=>opened());
  await p.evaluate(()=>{const e={id:'x1',at:shift(today(),-1)+'T20:00:00',pid:'beer',name:'Пиво',g:500,est:false,kcal:215,p:2,f:0,c:18};db.log.push(e);aggregate();Object.assign(dates.get(shift(today(),-1)),{alc:20,sugar:70});drawDay()});
  await p.click('#grip');await p.waitForFunction(()=>opened());assert.equal(await title(),'Оценка · 7 дней');assert.equal(await p.locator('#bars .line').count(),0);
  await p.click('[data-goal="alc"]');assert.equal(await title(),'Алкоголь · 7 дней');assert.match(await p.innerText('#bars .col:nth-last-child(2)'),/^20/);assert.equal(await p.getAttribute('[data-goal="alc"]','aria-pressed'),'true');
  await p.click('[data-goal="sugar"]');assert.equal(await p.innerText('#goal'),'Норма до 50 г');assert.equal(await p.locator('#bars .line').count(),1);assert.match(await p.innerText('#bars .col:nth-last-child(2)'),/^70/);
  assert.match(await p.getAttribute('#bars .col:nth-last-child(2) i','style'),/linear-gradient/);
  await p.click('[data-goal="sugar"]');assert.equal(await title(),'Оценка · 7 дней');
  await p.click('#bars .col:nth-last-child(2)');assert.equal(await p.innerText('#today'),'Дневник');assert.match(await p.innerText('#scoreCard .total'),/Оценка · \d+/);
  await p.click('#close');await p.waitForFunction(()=>!opened());await p.click('[data-goal="p"]');await p.waitForFunction(()=>opened());assert.equal(await title(),'Белок · 7 дней');
  assert.equal(await p.locator('#cal button,#mac button,#log .mark').count(),0);assert.deepEqual(p.errors,[]);
 }),
 T('ИИ заполняет базу только после проверки',async()=>{
  const b=backend();b.T.Products[1].splice(9,4,'',0,'','');const p=await start(b);await p.click('#prod');assert.match(await p.innerText('#fillAI'),/· 3/);
  await p.click('#fillAI');await p.click('#saveBtn');await p.waitForFunction('!filling&&!$("saveBtn").disabled');assert.match(await p.innerText('#fillState'),/не получены/);
  const order=await p.evaluate('missing().map(x=>x.id)');b.ai.gemini=order.map((id,i)=>({id:i+1,sugar:5,fiber:id==='1'?2.6:1,nova:id==='2'?3:1}));
  await p.click('#saveBtn');await p.waitForSelector('.fillRow');assert.equal(b.T.Products[1][11],'');
  const row=p.locator('.fillRow',{hasText:'Банан'});assert.equal(await row.locator('[data-f="sugar"]').inputValue(),'0');
  await row.locator('[data-f="fiber"]').fill('2,7');await p.click('#dismiss');await closed(p);assert.match(await p.innerText('#fillAI'),/Проверить/);
  await p.click('#fillAI');await row.locator('[data-f="sugar"]').fill('много');await p.click('#saveBtn');assert.match(await p.innerText('#fillError'),/Банан/);await row.locator('[data-f="sugar"]').fill('0');
  await p.click('#saveBtn');await closed(p);await idle(p);assert.deepEqual([...b.T.Products[1]].slice(10,13),[0,2.7,'простое']);assert.deepEqual([...b.T.Products[2]].slice(10,13),[0,1,'ультра']);
  assert.equal(b.T.Products[3][8],'оценка');assert.equal(await p.isVisible('#fillAI'),false);
 }),
 T('ИИ подставляет крепость нового напитка',async()=>{
  const b=backend();b.ai.gemini=[{name:'вино',quantity:150,unit:'мл',estimate:{name:'Вино белое',kcal:82,p:.1,f:0,c:2.6,abv:12,sugar:.5,fiber:0,nova:2}}];
  const p=await start(b);await p.fill('#tx','немного вина');await p.click('#send');await p.click('[data-nut="0"]');assert.equal(await p.inputValue('#tmpabv'),'12');
  await p.fill('#tmpabv','13');await p.click('#applyN');await p.click('#saveBtn');await closed(p);await idle(p);assert.deepEqual([...b.T.Products[4]].slice(9,13),[13,.5,0,'обработанное']);assert.equal(b.T.Products[4][8],'оценка');
 }),
 T('со старым скриптом новые показатели скрыты',async()=>{
  const b=backend(),raw=b.raw;b.raw=x=>raw(x).replace(',"abv","nutri"]',']');const p=await start(b);await p.click('#stats');
  assert.equal(await p.innerText('#extraCards'),'');await p.evaluate('productForm(db.products[0]);0');assert.equal(await p.locator('#nabv,#nsugar,#nnova').count(),0);await p.fill('#nkcal','90');await p.click('#saveBtn');await closed(p);
  await p.click('#settings');assert.equal(await p.locator('#scoreOpen,#scoreCard button').count(),0);assert.match(await p.evaluate(()=>document.getElementById('title').textContent),/Калории/);assert.deepEqual(p.errors,[]);
 }),
 T('клавиатура не закрывает поля',async()=>{
  // В тестовом браузере клавиатуры нет, поэтому подменяем размеры видимой части экрана.
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.addInitScript(()=>{const v=Object.assign(new EventTarget(),{height:844,offsetTop:0,scale:1});Object.defineProperty(window,'visualViewport',{value:v});
   window.keyboard=(height,offsetTop=0)=>{Object.assign(v,{height,offsetTop});v.dispatchEvent(new Event('resize'))}});
  const p=await device(backend(),context);await p.goto(URL);await connect(p);await idle(p);await addDish(p);
  const visible=async(id,height,top)=>{
   const r=await p.evaluate(id=>{const e=$(id),r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {top:r.top,bottom:r.bottom,hit:hit===e}},id);
   assert.ok(r.hit&&r.top>=top&&r.bottom<=top+height,id+' '+JSON.stringify(r)+' '+height+'+'+top);
  };
  const windows={"productForm(db.products[0])":['editName','nkcal','nc','unit'],"settings()":['goalkcal','goalc','gramStep'],"weightEdit()":['kg'],
   "dishForm(db.dishes[0])":['dishG','left'],"editDish(db.dishes[0])":['recipeName','g0','yield'],
   "startDraft([...db.products,...db.products].map(p=>({p,g:100})),false)":['g0','g3','g5']};
  for(const [height,top] of [[500,0],[420,0],[420,200],[340,120]])for(const [open,fields] of Object.entries(windows)){
   await p.evaluate(open+';0');
   for(const id of fields){await p.evaluate(([id,h,t])=>{$(id).focus({preventScroll:true});keyboard(h,t)},[id,height,top]);await p.waitForTimeout(40);await visible(id,height,top)}
   await p.evaluate('keyboard(844)');assert.equal(await p.evaluate('document.documentElement.classList.contains("keyboard")'),false);
   await p.evaluate('draft=null;closeDialog()');
  }
  await p.focus('#tx');await p.evaluate('keyboard(420,100)');await visible('tx',420,100);await p.fill('#tx','б');await p.waitForTimeout(40);
  const s=await p.evaluate('$("suggest").getBoundingClientRect().top');assert.ok(s>=100,'подсказки '+s);
  await p.evaluate('$("suggest").hidden=true;keyboard(844)');await p.click('#prod');await p.focus('#find');await p.evaluate('keyboard(420,0)');await visible('find',420,0);
  assert.deepEqual(p.errors,[]);
 }),
 T('часовой пояс сохраняется, старые записи не сдвигаются',async()=>{
  const p=await start();await say(p,'банан 100 г');const at=await p.evaluate('db.log[0].at');
  await p.click('#settings');assert.equal(await p.inputValue('#zone'),'240');await p.selectOption('#zone','180');await p.click('#saveBtn');await closed(p);
  await p.reload();await idle(p);assert.equal(await p.evaluate('zone'),180);assert.equal(await p.evaluate('db.log[0].at'),at);
  assert.ok(Math.abs(await p.evaluate('Date.parse(stamp()+"Z")-Date.now()')-3*3600000)<2000);
 }),
 ]);
 await T('кнопка включает новую версию',async()=>{
  const p=await start(),reg=`navigator.serviceWorker.register('./sw.js').then(watchUpdates)`;
  await p.evaluate(reg);await p.waitForFunction('navigator.serviceWorker.controller');assert.equal(await p.isVisible('#net'),false);
  swSuffix='abcdef';await p.evaluate('registration.update()');await p.waitForFunction('$("net").textContent.includes("Обновить")');
  await Promise.all([p.waitForEvent('load'),p.click('#net')]);await idle(p);
  assert.match((await p.evaluate('caches.keys()')).join(),/abcdef/);
 });
});
