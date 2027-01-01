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
 T('алкоголь считается в граммах спирта и виден в статистике',async()=>{
  const b=backend();b.T.Products.push(['9','Пиво светлое','',43,.5,0,3.6,'','']);const p=await start(b);await say(p,'пиво светлое 500 мл');
  await p.evaluate(`commit({id:idNew(),add:[{id:idNew(),pid:'9',g:1500,at:shift(today(),-1)+'T20:00:00'},{id:idNew(),pid:'1',g:100,at:shift(today(),-2)+'T20:00:00'}]})`);
  await p.click('#stats');assert.equal(await p.locator('[data-metric]').count(),4);assert.equal(await p.isVisible('#alcoholChart'),false);
  await p.click('[data-drink]');await p.fill('#nabv','5');await p.click('#saveBtn');await closed(p);await idle(p);
  const total=()=>p.innerText('#alc-statSummary');
  assert.equal(b.T.Products[4][9],5);assert.match(await total(),/^78,9 г/);assert.match(await p.innerText('#alc-frequency'),/Дни без алкоголя\s*1 из 2/);
  assert.equal(await p.isVisible('#alcoholHint'),false);assert.match(await p.innerText('#alc-openPoint'),/19,7 г/);
  const main=await p.innerText('#openPoint');
  await p.click('#alc-stepBack');assert.match(await p.innerText('#alc-openPoint'),/59,2 г/);assert.equal(await p.locator('#alc-openPoint .excessValue').count(),1);
  assert.equal(await p.innerText('#openPoint'),main);
  await p.click('#alc-openPoint');assert.match(await p.innerText('#dialog'),/Спирт 59,2 г/);await p.click('#dismiss');await closed(p);
  for(const period of [14,30,90,0]){
   await p.click('[data-period="'+period+'"]');assert.match(await total(),/^78,9 г/);
   assert.equal(await p.evaluate('mainChart.model.start===alcoholChart.model.start'),true);
   for(const id of ['#alc-openPoint','#alc-rules','#openPoint','#rules']){await p.click(id);await p.click('#dismiss');await closed(p)}
   const box=await p.locator('#alc-trendPlot').boundingBox();await p.click('#alc-trendPlot',{position:{x:box.width*.3,y:box.height/2}});
  }
  await p.click('#settings');await p.fill('#alcDay','70');await p.click('#saveBtn');await closed(p);await p.click('[data-period="7"]');assert.match(await total(),/70 г в день/);
  await p.click('[data-metric="1"]');assert.match(await p.innerText('#statSummary'),/Цель 110/);assert.match(await total(),/^78,9 г/);
  assert.equal(await p.evaluate('new Set([...document.querySelectorAll("[id]")].map(e=>e.id)).size===document.querySelectorAll("[id]").length'),true);
  assert.deepEqual(p.errors,[]);
 }),
 T('ИИ подставляет крепость нового напитка',async()=>{
  const b=backend();b.ai.gemini=[{name:'вино',quantity:150,unit:'мл',estimate:{name:'Вино белое',kcal:82,p:.1,f:0,c:2.6,abv:12}}];
  const p=await start(b);await p.fill('#tx','немного вина');await p.click('#send');await p.click('[data-nut="0"]');assert.equal(await p.inputValue('#tmpabv'),'12');
  await p.fill('#tmpabv','13');await p.click('#applyN');await p.click('#saveBtn');await closed(p);await idle(p);assert.equal(b.T.Products[4][9],13);assert.equal(b.T.Products[4][8],'оценка');
 }),
 T('со старым скриптом алкоголь скрыт',async()=>{
  const b=backend(),raw=b.raw;b.raw=x=>raw(x).replace(',"abv"]',']');const p=await start(b);await p.click('#stats');
  assert.equal(await p.isVisible('#alc-trends'),false);await p.evaluate('productForm(db.products[0]);0');assert.equal(await p.locator('#nabv').count(),0);await p.fill('#nkcal','90');await p.click('#saveBtn');await closed(p);assert.deepEqual(p.errors,[]);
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
