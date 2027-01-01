// Запускает настоящий скрипт Apps Script с таблицей в памяти. Внешних запросов нет.
const fs=require('fs'),vm=require('vm'),path=require('path'),crypto=require('crypto');
const code=fs.readFileSync(path.join(__dirname,'..','Code(1).gs'),'utf8');
module.exports=function(){
 const names=['Products','Log','Weight','Dishes','DishIngredients','TrackerSync','Settings'];
 const T={},ids={},ai={gemini:null,deepseek:null};
 names.forEach((n,i)=>ids[n]=i);
 const props={APP_PASSWORD:'x',SHEET_ID:'s',GEMINI_API_KEY:'k',TRACKER_V2:JSON.stringify({id:'s',source:'src',sheets:ids})};
 const last=n=>{let i=T[n].length;while(i&&(T[n][i-1]||[]).every(v=>v===''||v==null))i--;return i};
 const cell=c=>c.userEnteredValue?Object.values(c.userEnteredValue)[0]:'';
 const sheet=n=>({getLastRow:()=>last(n),getMaxColumns:()=>T[n][0].length,getSheetId:()=>ids[n],setFrozenRows(){},insertColumnsAfter(c,k){for(const r of T[n]){while(r.length<c)r.push('');r.splice(c,0,...Array(k).fill(''))}},
  getRange:(r,c,h=1,w=1)=>({
   getValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>T[n][r-1+i]?.[c-1+j]??'')),
   setValues(v){v.forEach((row,i)=>{T[n][r-1+i]??=[];row.forEach((x,j)=>T[n][r-1+i][c-1+j]=x)})},
   setValue(x){T[n][r-1][c-1]=x}})});
 const reply=v=>({getResponseCode:()=>v?200:400,getContentText:()=>JSON.stringify(v)});
 const ctx={console:{log(){},warn(){}},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]||null,setProperty:(k,v)=>props[k]=v})},
  LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
  ContentService:{MimeType:{},createTextOutput:t=>({setMimeType:()=>t})},
  Utilities:{sleep(){},getUuid:()=>crypto.randomUUID()},
  UrlFetchApp:{fetch:url=>url.includes('googleapis')?
   reply(ai.gemini&&{candidates:[{content:{parts:[{text:JSON.stringify({items:ai.gemini})}]}}]}):
   reply(ai.deepseek&&{choices:[{message:{content:JSON.stringify({items:ai.deepseek})}}]})},
  SpreadsheetApp:{flush(){},openById:()=>({getSheetByName:sheet})},
  Sheets:{Spreadsheets:{get(){},
   Values:{batchGet:(_,o)=>({valueRanges:o.ranges.map(r=>{const n=r.split('!')[0];if(n!=='Settings'&&r.slice(-1).charCodeAt(0)-64>T[n][0].length)throw Error('Range exceeds grid limits');return {values:(n==='Settings'?T[n].map(x=>[x[1]]):T[n].slice(1)).map(x=>[...x])}})})},
   batchUpdate:({requests})=>{for(const {appendCells:a,updateCells:u} of requests){
    if(a){const n=names[a.sheetId];T[n].length=last(n);a.rows.forEach(r=>T[n].push(r.values.map(cell)))}
    else if(u.start){const n=names[u.start.sheetId];u.rows.forEach((r,i)=>r.values.forEach((c,j)=>{T[n][u.start.rowIndex+i][u.start.columnIndex+j]=cell(c)}))}
    else T[names[u.range.sheetId]][u.range.startRowIndex]=[];
   }}}}};
 vm.createContext(ctx);vm.runInContext(code,ctx);
 const schema=vm.runInContext('SCHEMA',ctx);
 for(const n in schema)T[n]=[[...schema[n]]];
 T.Settings=[['норма ккал',2000],['белки, г',110],['жиры, г',65],['углеводы, г',220]];
 T.Products.push(['1','Банан','',89,1.1,.3,22.8,120,'подтверждён'],['2','Куриная грудка','',165,31,3.6,0,'','подтверждён'],['3','Рис варёный','',116,2.2,.5,25,'','оценка']);
 const raw=body=>ctx.doPost({postData:{contents:body}});
 return {T,ctx,ai,props,raw,post:o=>JSON.parse(raw(JSON.stringify({password:'x',action:'sync24',...o})))};
};
