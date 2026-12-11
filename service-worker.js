const CACHE='moriken-sieve-pwa-v0.1.2';
const ASSETS=['./','./index.html','./styles.css','./calc-core.js','./xlsx-lite.js','./app.js','./storage.js','./print-common.js','./print.html','./print-transfer.js','./manifest.webmanifest','./app-info.json','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'})))));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('moriken-sieve-pwa-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting();});
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    if(url.pathname.endsWith('/app-info.json')){
      try{const fresh=await fetch(req,{cache:'no-store'});if(fresh.ok) return fresh;}catch(e){}
      return (await cache.match('./app-info.json'))||Response.error();
    }
    const cached=await cache.match(req,{ignoreSearch:true});
    if(cached)return cached;
    try{return await fetch(req);}catch(e){
      if(req.mode==='navigate'){
        if(url.pathname.endsWith('/print.html'))return (await cache.match('./print.html'))||Response.error();
        return (await cache.match('./index.html'))||Response.error();
      }
      return Response.error();
    }
  })());
});
