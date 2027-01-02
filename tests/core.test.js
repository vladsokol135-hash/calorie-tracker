const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const backend=require('./backend.js'),read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const shared=f=>read(f).match(/^const K=[\s\S]*?^ return db;\n}/m)[0];
const c={};vm.createContext(c);vm.runInContext(shared('index.html')+';Object.assign(globalThis,{apply,version,copy})',c);
const at='2026-12-01T10:00:00',part=(pid,g)=>({pid,name:pid,g,kcal:100,p:10,f:5,c:2});
const dish={id:'mk',dish:{id:'dish-1',name:'Суп',total:1000,at,parts:[part('2',500)]}};
// Содержимое без учёта порядка полей.
const plain=d=>JSON.stringify([d.products,d.log,d.dishes,d.weights].map(a=>a.map(x=>c.version(x)+JSON.stringify((x.parts||[]).map(c.version))).sort()).concat(c.version(d.goals)));

test('расчёт в приложении и скрипте одинаков',()=>assert.equal(shared('index.html'),shared('Code(1).gs')));
test('ключ кеша соответствует index.html',()=>{const k=require('./cache-key.js');assert.equal(k.actual,k.expected,'node tests/cache-key.js --write')});
test('старое приложение работает с новым скриптом',()=>{
 const b=backend(),d=b.post({rev:-1,force:true,ops:[]}).db;
 const r=b.post({rev:0,ops:[{id:'a',products:[],add:[{id:'a.0',pid:'1',g:50,at,before:c.version(d.products[0])}]}]});
 assert.equal(r.ok,true);assert.deepEqual([...r.ack],['a']);assert.equal(b.T.Log.length,2);
});
test('повтор операции не создаёт вторую запись',()=>{
 const b=backend(),op={id:'a',add:[{id:'a.0',pid:'1',g:50,at}]};
 b.post({rev:0,ops:[op]});
 assert.deepEqual(b.post({rev:0,ops:[],pending:['a','zz']}).ack,['a']);
 assert.deepEqual(b.post({rev:1,ops:[op]}).ack,['a']);assert.equal(b.T.Log.length,2);
});
test('строки без ID и с повтором ID получают новый',()=>{
 for(const force of [true,false]){
  const b=backend();b.T.Products.push(['','Кефир','',50,3,2,4,'',''],['1','Банан сушёный','',300,3,1,80,'','']);
  b.T.Log.push([46000.5,'Банан',100,89,1,0,23,'база','1','']);
  if(!force)assert.equal(b.post({rev:0,ops:[{id:'a',add:[{id:'a.0',pid:'1',g:5,at}]}]}).ok,true);
  const r=b.post({rev:-1,force:true,ops:[]});
  assert.equal(r.ok,true);assert.equal(new Set(b.T.Products.slice(1).map(x=>x[0])).size,5);assert.ok(b.T.Log[1][9]);
  assert.deepEqual(b.post({rev:-1,force:true,ops:[]}).db,r.db);
  b.ctx.setupTracker();
 }
});
test('текстовая дата читается, а ошибка указывает строку',()=>{
 const b=backend();b.T.Log.push(['05.12.2026 09:30','Банан',100,89,1,0,23,'база','1','L']);
 assert.equal(b.post({force:true,rev:-1}).db.log[0].at.slice(0,16),'2026-12-05T09:30');
 b.T.Log[1][0]='вчера';assert.match(b.post({force:true,rev:-1}).error,/Лист Log, строка 2/);
});
test('ручная правка возвращает свежие данные вместо ошибки',()=>{
 const b=backend(),p=b.post({rev:-1,force:true}).db.products[0];b.T.Products[1][3]=95;
 const r=b.post({rev:0,ops:[{id:'a',products:[{value:{...p,unit:100},before:c.version(p)}]}]});
 assert.equal(r.ok,true);assert.equal(r.db.products[0].kcal,95);assert.deepEqual(r.ack,[]);assert.ok(r.rejected);assert.equal(b.T.Products[1][7],120);
});
test('правка блюда меняет состав, порции и остаток',()=>{
 const b=backend();b.post({rev:0,ops:[dish,{id:'e',add:[{id:'e.0',pid:'dish-1',g:200,at}]}]});
 let d=b.post({force:true,rev:-1}).db;assert.equal(d.log[0].kcal,100);
 const edit=(total,parts)=>({id:'x'+total,dishEdit:{id:'dish-1',before:c.version(d.dishes[0]),name:'Бульон',total,parts}});
 assert.match(b.post({rev:2,ops:[edit(150,[part('2',500)])]}).rejected,/израсходовано 200/);
 const r=b.post({rev:2,ops:[edit(500,[part('2',250),part('1',250)])]});assert.equal(r.rejected,undefined);
 d=b.post({force:true,rev:-1}).db;
 assert.equal(d.dishes[0].left,300);assert.equal(d.dishes[0].parts.length,2);assert.equal(d.log[0].name,'Бульон');assert.equal(d.log[0].kcal,200);
 assert.equal(b.T.DishIngredients.filter(x=>x.length).length,3);
});
test('ИИ: неверная оценка не отменяет фразу, причина перехода видна',()=>{
 const b=backend(),items=[{product_id:'1',name:'банан',quantity:'2',unit:'шт'},{name:'масло',quantity:0,unit:'ложка',estimate:{kcal:900,p:0,f:100.5,c:0}}];
 const ask=()=>b.post({action:'recognize2',text:'x',catalog:[]});
 b.ai.gemini=items;let r=ask();assert.equal(r.items.length,2);assert.equal(r.items[0].quantity,2);assert.equal(r.items[1].quantity,null);assert.equal(r.notice,undefined);
 b.ai.gemini=null;b.ai.deepseek=items;b.props.DEEPSEEK_API_KEY='k';assert.match(ask().notice,/DeepSeek.*Gemini \(400\)/);
});
test('новые столбцы добавляются сами и не портят данные',()=>{
 const titles=['Крепость, %','Добавленный сахар, г','Клетчатка, г','Переработка'];
 // 9 — таблица до версии 2.6, 10 — после неё. Справа могут быть личные заметки.
 for(const width of [9,10])for(const mine of [null,'моё']){
  const b=backend();b.T.Products.forEach((r,i)=>{r.length=width;if(mine)r[width]=i===1?mine:''});
  if(width===10)b.T.Products[1][9]=5;
  const r=b.post({rev:-1,force:true});assert.equal(r.ok,true);assert.deepEqual([...b.T.Products[0].slice(9,13)],titles);
  assert.equal(r.db.products[0].abv,width===10?5:undefined);assert.equal('sugar' in r.db.products[0],false);
  if(mine)assert.equal(b.T.Products[1][13],mine);
  b.T.Products[1].splice(10,3,0,'2,5','Ультра');const p=b.post({rev:-1,force:true}).db.products[0];assert.deepEqual([p.sugar,p.fiber,p.nova],[0,2.5,3]);
  b.ctx.setupTracker();for(const t of titles)assert.equal(b.T.Products[0].filter(x=>x===t).length,1);
 }
});
test('ноль и «неизвестно» различаются, старое приложение не стирает новые поля',()=>{
 const b=backend();let d=b.post({rev:-1,force:true}).db,rev=0;
 const save=v=>{const p=d.products[0],r=b.post({rev,ops:[{id:'o'+rev,products:[{value:{id:p.id,name:p.name,synonyms:'',unit:p.unit+1,est:false,kcal:p.kcal,p:p.p,f:p.f,c:p.c,...v},before:c.version(p)}]}]});
  assert.equal(r.rejected,undefined);rev=r.rev;d=b.post({rev,force:true}).db;const q=d.products[0];return [q.sugar,q.fiber,q.nova]};
 assert.deepEqual(save({sugar:0,fiber:2.6,nova:2}),[0,2.6,2]);assert.deepEqual(b.T.Products[1].slice(10,13),[0,2.6,'обработанное']);
 assert.deepEqual(save({}),[0,2.6,2]);assert.deepEqual(save({sugar:null,fiber:null,nova:null}),[undefined,undefined,undefined]);
 for(const bad of [{sugar:101},{fiber:-1},{nova:4}])assert.ok(b.post({rev,ops:[{id:'x',products:[{value:{...d.products[0],...bad},before:c.version(d.products[0])}]}]}).rejected);
});
test('цели показателей общие для всех устройств',()=>{
 const b=backend();assert.equal(Object.keys(b.post({rev:-1,force:true}).db.prefs).length,0);
 b.post({rev:0,ops:[{id:'a',prefs:{fiber:30}}]});const {prefs}=b.post({rev:-1,force:true}).db;assert.equal(prefs.fiber,30);assert.equal(prefs.sugar,undefined);
 assert.ok(b.post({rev:1,ops:[{id:'b',prefs:{fiber:'много'}}]}).rejected);
});
test('оценка ИИ не меняет таблицу и отбрасывает лишнее',()=>{
 const b=backend(),items=[{id:'p1',name:'Кола',kcal:42,p:0,f:0,c:10.6},{id:'p2',name:'Хлеб',kcal:250,p:8,f:3,c:48}],before=JSON.stringify(b.T);
 const ask=()=>b.post({action:'enrich',items});
 b.ai.gemini=[{id:1,sugar:35,fiber:0,nova:3,abv:null},{id:'2',sugar:'2,5',fiber:6,nova:9},{id:7,sugar:1}];
 assert.deepEqual(JSON.parse(JSON.stringify(ask().items)),[{id:'p1',sugar:10.6,fiber:0,nova:3,abv:null},{id:'p2',sugar:2.5,fiber:6,nova:null,abv:null}]);
 assert.equal(JSON.stringify(b.T),before);
 b.ai.gemini=null;b.ai.deepseek=[{id:1,sugar:10,fiber:0,nova:3}];b.props.DEEPSEEK_API_KEY='d';assert.equal(ask().items.length,1);
 b.ai.deepseek=null;assert.equal(ask().ok,false);assert.equal(b.post({action:'enrich',items:[]}).ok,false);
});
test('крепость сохраняется, старое приложение её не стирает, пустое поле убирает',()=>{
 const b=backend();let d=b.post({rev:-1,force:true}).db,rev=0;
 const save=abv=>{const p=d.products[0],value={...p,unit:p.unit+1};delete value.abv;if(abv!==undefined)value.abv=abv;
  const r=b.post({rev,ops:[{id:'o'+rev,products:[{value,before:c.version(p)}]}]});assert.equal(r.rejected,undefined);rev=r.rev;d=b.post({rev,force:true}).db;return d.products[0].abv};
 assert.equal(save(5),5);assert.equal(b.T.Products[1][9],5);assert.equal(save(undefined),5);assert.equal(save(0),undefined);assert.equal(b.T.Products[1][9],'');
 assert.match(b.post({rev,ops:[{id:'x',products:[{value:{...d.products[0],abv:140},before:c.version(d.products[0])}]}]}).rejected,/Крепость/);
});
test('чужой пароль и другая таблица отклоняются',()=>{
 const b=backend();assert.equal(b.post({password:'y'}).auth,true);assert.equal(b.post({source:'other'}).otherSource,true);
});
test('случайные операции одинаковы на устройстве и в таблице',()=>{
 let seed=7;const R=()=>(seed=(seed*16807)%2147483647)/2147483647,pick=a=>a[Math.floor(R()*a.length)],num=(m,k=10)=>Math.ceil(R()*m*k)/k;
 let total=0,edits=0;
 for(let run=0;run<60;run++){
  const b=backend();let n=0,{db,rev}=b.post({rev:-1,force:true});const id=p=>p+(++n);
  for(let batch=0;batch<12;batch++){
   const ops=[];let local=c.copy(db);
   for(let k=0;k<3;k++){
    const o={id:id('o')},t=R(),p=pick(local.products),e=pick(local.log),d=pick(local.dishes),w=pick(local.weights);
    const parts=()=>[{name:p.name,pid:p.id,g:num(400),kcal:p.kcal,p:p.p,f:p.f,c:p.c}];
    if(t<.15||!p)o.products=[{value:{id:id('p'),name:'Продукт '+n,synonyms:'',unit:pick([0,55.5]),est:R()<.5,kcal:num(900),p:num(30,100),f:num(30,100),c:num(30,100),...(R()<.3?{abv:num(50)}:{}),...(R()<.4?{sugar:pick([0,num(50)]),fiber:num(50),nova:pick([1,2,3])}:{})},before:null}];
    else if(t<.4)o.add=[{id:o.id+'.0',pid:pick([...local.products,...local.dishes]).id,g:num(300),at}];
    else if(t<.5)o.products=[{value:{...p,kcal:num(900),est:false,abv:pick([0,12.5]),sugar:pick([null,0,7.5]),nova:pick([null,3])},before:c.version(p)}];
    else if(t<.6&&e)o.entry={id:e.id,g:num(300),at,before:c.version(e)};
    else if(t<.65&&e)o.entry={id:e.id,remove:true,before:c.version(e)};
    else if(t<.75)o.dish={id:id('dish-'),name:'Блюдо',total:num(2000)+500,at,parts:parts()};
    else if(t<.85&&d)o.dishEdit={id:d.id,before:c.version(d),name:'Блюдо '+n,total:num(2000)+500,parts:[...parts(),...parts()]};
    else if(t<.88&&d)o.stock={id:d.id,left:0,closed:true,before:c.version(d)};
    else if(t<.94)o.weight={id:id('w'),kg:num(100,100),at};
    else if(w)o.weightEdit={id:w.id,before:c.version(w),kg:num(100,100),at,remove:R()<.3};
    else o.remove={id:p.id,before:c.version(p)};
    try{local=c.apply(c.copy(local),o);ops.push(o);edits+=!!o.dishEdit}catch(_){}
   }
   if(!ops.length)continue;
   total+=ops.length;const r=b.post({rev,ops});assert.equal(r.rejected,undefined);rev=r.rev;
   db=b.post({rev,force:true}).db;assert.equal(plain(db),plain(local));
  }
 }
 assert.ok(total>1500&&edits>50);
});
