// Nhắc việc: service worker, một đoạn mã chạy ngầm của trình duyệt. Nó lo hai việc:
//  1. Giữ một bản của app trong máy, để mất mạng vẫn mở được.
//  2. Nhận cú bấm vào thông báo rồi chuyển cho app.
// Cách lấy file: hỏi mạng trước để luôn có bản mới nhất; mạng chậm quá 3 giây hoặc mất mạng thì dùng bản trong máy.
const CACHE = 'nhac-viec-3'; // sửa app thì tăng số này, và tăng cả BUILD trong app.js
const FILES = ['./', 'styles.css', 'logic.js', 'chat.js', 'sync.js', 'app.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const KNOWN = new Set(FILES.map(f => new URL(f, self.location).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('nhac-viec-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Địa chỉ của một yêu cầu, bỏ phần sau dấu ? và coi index.html như thư mục gốc.
function keyOf(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return '';
  url.search = ''; url.hash = '';
  return url.href.replace(/\/index\.html$/, '/');
}
self.addEventListener('fetch', event => {
  const request = event.request, key = request.method === 'GET' ? keyOf(request) : '';
  if (!KNOWN.has(key)) return; // file lạ và các lời gọi tới máy chủ (api/): để trình duyệt tự lo, không giữ bản nào
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fromNet = fetch(request).then(res => { if (res.ok) cache.put(key, res.clone()); return res; });
    const slow = new Promise(done => setTimeout(done, 3000, null));
    try {
      const res = await Promise.race([fromNet, slow]);
      if (res && res.ok) return res;
    } catch (e) { /* mất mạng: dùng bản trong máy ở dưới */ }
    return (await cache.match(key)) || fromNet;
  })());
});

// Người dùng bấm vào thông báo, hoặc bấm nút "Xong" / "10 phút nữa" trên thông báo.
self.addEventListener('notificationclick', event => {
  const id = (event.notification.data && event.notification.data.id) || '', action = event.action || 'open';
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = all.filter(c => c.url.startsWith(self.registration.scope));
    if (mine.length) {
      const win = mine.find(c => c.focused) || mine[0];
      if (id) win.postMessage({ type: 'nhac', id, action });
      if (action === 'open' && win.focus) await win.focus().catch(() => {});
    } else if (self.clients.openWindow) {
      await self.clients.openWindow(id ? `./#nhac=${action}:${id}` : './');
    }
  })());
});
