// Кешируем только оболочку, не запросы и ответы Apps Script.
const prefix='green-v2:'+self.registration.scope+'::',key=prefix+'43fa63bbb810';
const assets=['index.html','manifest.webmanifest','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(key).then(c=>c.addAll(assets.map(path=>new Request(new URL(path,self.registration.scope),{cache:'reload'}))))));
// Новая версия включается сразу только по кнопке «Обновить».
self.addEventListener('message',e=>{if(e.data==='activate')self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const n of await caches.keys())if(n.startsWith(prefix)&&n!==key)await caches.delete(n);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return;
 const path=new URL(e.request.url).pathname,base=new URL(self.registration.scope).pathname;
 const rel=path.slice(base.length)||'index.html';
 if(!assets.includes(rel))return;
 e.respondWith(caches.open(key).then(c=>c.match(rel)).then(r=>r||fetch(e.request)));
});
