/* 『相棒』Service Worker：バージョン分けキャッシュ＋オフライン対応（企画書9節）
 *
 * キャッシュは版ごとに固定する。新版を出すときは CACHE_VERSION の名前を上げ、
 * 新しいキャッシュへ一式をまとめて入れて切り替える。
 * 稼働中のキャッシュへ裏で個別に上書き（stale-while-revalidate の put）はしない。
 * ファイル単位で古い版と新しい版が混ざるのを防ぐためである（企画書10節）。
 */
var CACHE_VERSION = 'aibou-v2';
var CORE_FILES = [
  './',
  './index.html',
  './engine.js',
  './game.js',
  './manifest.json',
  './scenario/era1.json',
  './icon-192.svg',
  './icon-512.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      // ブラウザの HTTP キャッシュから古いファイルを拾わないよう、取り直してから入れる
      return Promise.all(CORE_FILES.map(function (url) {
        return fetch(new Request(url, { cache: 'reload' })).then(function (res) {
          if (!res || !res.ok) throw new Error('install fetch failed: ' + url);
          return cache.put(url, res);
        });
      }));
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE_VERSION) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      if (cached) return cached; // この版のキャッシュにあるものは、そのまま返す（裏更新しない）
      return fetch(event.request).catch(function () {
        // オフラインで未キャッシュのページ遷移は、キャッシュ済みの入口を返す
        if (event.request.mode === 'navigate') return caches.match('./index.html');
        return new Response('', { status: 504, statusText: 'offline' });
      });
    })
  );
});
