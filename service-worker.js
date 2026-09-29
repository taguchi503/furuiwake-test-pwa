const CACHE='moriken-sieve-pwa-v0.1.0-build3';
const ASSETS=['./','./index.html','./styles.css','./calc-core.js','./xlsx-lite.js','./app.js','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('moriken-sieve-pwa-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request).then(resp=>{
    if(!resp||resp.status!==200||resp.type==='opaque')return resp;
    const copy=resp.clone();caches.open(CACHE).then(c=>c.put(event.request,copy));return resp;
  }).catch(()=>event.request.mode==='navigate'?caches.match('./index.html'):undefined)));
});
