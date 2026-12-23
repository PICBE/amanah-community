/* Amanah Community - Service Worker (Sprint 1: shell cache + offline dasar)
 * Sprint 5 akan menambahkan IndexedDB + outbox sinkronisasi.
 * Naikkan VERSION setiap kali aset shell (app.js/app.css/index.html) berubah.
 */
const VERSION = 'amanah-v27';
const SHELL = [
  '/',
  '/index.html',
  '/src/app.css',
  '/src/app.js',
  // Panel inventaris adalah skrip terpisah: tanpa entri ini, pengguna yang
  // pernah membuka aplikasi akan mendapat index.html baru tetapi app.js
  // memanggil `AmanahInventory` yang tidak pernah tersimpan di cache.
  '/src/inventory-ui.js',
  '/src/i18n.js',
  '/src/locales/id.js',
  '/src/locales/en.js',
  '/src/locales/ar.js',
  '/src/locales/zh-Hans.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      // Simpan ulang sebagai respons bersih agar tidak tersimpan sebagai redirect
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload' });
            if (!res.ok) return;
            const body = await res.blob();
            await cache.put(url, new Response(body, { status: 200, headers: res.headers }));
          } catch {
            /* lewati aset yang gagal */
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== VERSION && k.startsWith('amanah-')).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // API: selalu jaringan, jangan pernah di-cache
  if (url.pathname.startsWith('/api/')) return;

  // Navigasi: cache shell lebih dulu, fallback jaringan
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(VERSION);
        const cached = await cache.match('/index.html');
        if (cached) return cached;
        try {
          return await fetch(request);
        } catch {
          return new Response('Aplikasi sedang offline.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        }
      })()
    );
    return;
  }

  // Aset shell: cache-first, lalu jaringan
  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      } catch {
        return new Response('', { status: 504 });
      }
    })()
  );
});

/* ------------------------------------------------------------------
 * WEB PUSH: notifikasi dari pengelola/developer platform
 * ------------------------------------------------------------------ */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Amanah Community', body: event.data ? event.data.text() : '' };
  }

  // Chrome/Android wajib menampilkan notifikasi untuk setiap push. Push tanpa
  // muatan (mis. uji dari DevTools atau pengingat kosong) tetap diberi judul,
  // kalau tidak peramban mencatat galat "push event was not shown".
  if (!data.title && !data.body) {
    data = { ...data, title: 'Amanah Community', body: data.body || '' };
  }

  // Jenis push menentukan lonceng mana yang harus disegarkan di aplikasi:
  // `platform` -> /user/notifications, `organization` -> /user/organization-notifications.
  const type = data.type || 'platform';
  const notificationId = data.notificationId || data.notification_id || null;
  // Satu tag per siaran: dua pengumuman berbeda tidak saling menimpa di baki
  // notifikasi, tetapi kiriman ulang siaran yang sama tetap memakai satu kartu.
  const tag = `${type}-${notificationId || 'umum'}`;
  const title = data.title || 'Amanah Community';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag,
    renotify: false,
    data: {
      url: data.url || '/',
      notificationId,
      type
    }
  };
  if (data.image) options.image = data.image;

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // Beri tahu semua tab yang terbuka agar jumlah belum dibaca disegarkan.
      // `type` dikirim balik supaya aplikasi tahu lonceng mana yang harus dimuat ulang.
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        client.postMessage({
          type: 'notification-received',
          notificationId,
          notificationType: type
        });
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  const targetUrl = new URL(target, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin)) {
          await client.focus();
          client.postMessage({
            type: 'push',
            notificationId: event.notification.data?.notificationId || null,
            // Tanpa ini aplikasi tidak tahu lonceng mana yang harus disegarkan
            // saat notifikasi diklik (platform atau organisasi).
            notificationType: event.notification.data?.type || 'platform'
          });
          return;
        }
      }
      await self.clients.openWindow(targetUrl);
    })()
  );
});
