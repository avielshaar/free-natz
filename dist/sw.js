const SHELL='lm-shell-1796675273',TILES='lm-tiles-v2';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==SHELL&&k!==TILES).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET')return;
  if(u.hostname.endsWith('arcgisonline.com')){
    e.respondWith(caches.open(TILES).then(async c=>{const hit=await c.match(e.request);
      const net=fetch(e.request).then(r=>{if(r.ok||r.type==='opaque')c.put(e.request,r.clone());return r}).catch(()=>hit);
      return hit||net}));
    return;
  }
  if(u.origin===location.origin){
    e.respondWith(fetch(e.request).then(r=>{
      if(r.ok){const cp=r.clone();caches.open(SHELL).then(c=>c.put(e.request,cp));}
      return r;
    }).catch(()=>caches.match(e.request).then(h=>h||caches.match(new URL('./',self.location).href))));
  }
});
