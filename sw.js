// Service worker do Bue Calendar.
// Guarda a tela do app (HTML, CSS, JS e ícones) para abrir sem internet.
// Os dados da planilha ficam guardados pelo próprio app, no aparelho.
// Ao mudar qualquer arquivo da tela, aumente a versão abaixo (v3, v4...).
const VERSAO = 'bue-v6';
const CASCA = ['./', 'index.html', 'app.css', 'app.js', 'legado.html', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(CASCA)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    // apaga só caches antigos do Bue Calendar (o Bue Planner usa o mesmo endereço base)
    .then(ks => Promise.all(ks.filter(k => k.startsWith('bue-v') && k !== VERSAO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Rede primeiro (até 4 s), para pegar sempre a versão mais nova da tela;
// sem internet, usa a cópia guardada.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const daRede = fetch(e.request).then(r => {
    if (r.ok) { const copia = r.clone(); caches.open(VERSAO).then(c => c.put(e.request, copia)); }
    return r;
  });
  const limite = new Promise((_, nao) => setTimeout(() => nao(new Error('lento')), 4000));
  e.respondWith(
    Promise.race([daRede, limite])
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then(r => r || daRede.catch(() => caches.match('index.html'))))
  );
});
