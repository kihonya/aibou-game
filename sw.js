/* 『相棒』Service Worker：バージョン分けキャッシュ＋オフライン対応（企画書9節）
 *
 * キャッシュは版ごとに固定する。新版を出すときは CACHE_VERSION の名前を上げ、
 * 新しいキャッシュへ一式をまとめて入れて切り替える。
 * 稼働中のキャッシュへ裏で個別に上書き（stale-while-revalidate の put）はしない。
 * ファイル単位で古い版と新しい版が混ざるのを防ぐためである（企画書10節）。
 */
var CACHE_VERSION = 'aibou-v48';
var CORE_FILES = [
  './',
  './index.html',
  './engine.js',
  './game.js',
  './manifest.json',
  './scenario/era1.json',
  './scenario/trivia1.json',
  './scenario/era2.json',
  './scenario/trivia2.json',
  './scenario/era3.json',
  './scenario/trivia3.json',
  './scenario/era4.json',
  './scenario/trivia4.json',
  './icon-192.svg',
  './icon-512.svg',
  './art/e1_01_01.jpg',
  './art/e1_01_02.jpg',
  './art/e1_01_03.jpg',
  './art/e1_01_04.jpg',
  './art/e1_01_05.jpg',
  './art/e1_01_06.jpg',
  './art/e1_01_07.jpg',
  './art/e1_02_01.jpg',
  './art/e1_02_02.jpg',
  './art/e1_02_03.jpg',
  './art/e1_02_04.jpg',
  './art/e1_02_05.jpg',
  './art/e1_02_06.jpg',
  './art/e1_02_07.jpg',
  './art/e1_03_01.jpg',
  './art/e1_03_02.jpg',
  './art/e1_03_03.jpg',
  './art/e1_03_04.jpg',
  './art/e1_03_05.jpg',
  './art/e1_03_06.jpg',
  './art/e1_03_07.jpg',
  './art/e1_04_01.jpg',
  './art/e1_04_02.jpg',
  './art/e1_04_03.jpg',
  './art/e1_04_04.jpg',
  './art/e1_04_05.jpg',
  './art/e1_04_06.jpg',
  './art/e1_04_07.jpg',
  './art/e1_05_01.jpg',
  './art/e1_05_02.jpg',
  './art/e1_05_03.jpg',
  './art/e1_05_04.jpg',
  './art/e1_05_05.jpg',
  './art/e1_05_06.jpg',
  './art/e1_05_07.jpg',
  './art/e1_06_01.jpg',
  './art/e1_06_02.jpg',
  './art/e1_06_03.jpg',
  './art/e1_06_04.jpg',
  './art/e1_06_05.jpg',
  './art/e1_06_06.jpg',
  './art/e1_06_07.jpg',
  './art/e1_07_01.jpg',
  './art/e1_07_02.jpg',
  './art/e1_07_03.jpg',
  './art/e1_07_04.jpg',
  './art/e1_07_05.jpg',
  './art/e1_07_06.jpg',
  './art/e1_07_07.jpg',
  './art/e1_08_01.jpg',
  './art/e1_08_02.jpg',
  './art/e1_08_03.jpg',
  './art/e1_08_04.jpg',
  './art/e1_08_05.jpg',
  './art/e1_08_06.jpg',
  './art/e1_08_07.jpg',
  './art/e1_09_01.jpg',
  './art/e1_09_02.jpg',
  './art/e1_09_03.jpg',
  './art/e1_09_04.jpg',
  './art/e1_09_05.jpg',
  './art/e1_09_06.jpg',
  './art/e1_09_07.jpg',
  './art/e1_10_01.jpg',
  './art/e1_10_02.jpg',
  './art/e1_10_03.jpg',
  './art/e1_10_04.jpg',
  './art/e1_10_05.jpg',
  './art/e1_10_06.jpg',
  './art/e1_10_07.jpg',
  './art/e2_01_01.jpg',
  './art/e2_01_02.jpg',
  './art/e2_01_03.jpg',
  './art/e2_01_04.jpg',
  './art/e2_01_05.jpg',
  './art/e2_01_06.jpg',
  './art/e2_01_07.jpg',
  './art/e2_02_01.jpg',
  './art/e2_02_02.jpg',
  './art/e2_02_03.jpg',
  './art/e2_02_04.jpg',
  './art/e2_02_05.jpg',
  './art/e2_02_06.jpg',
  './art/e2_02_07.jpg',
  './art/e2_03_01.jpg',
  './art/e2_03_02.jpg',
  './art/e2_03_03.jpg',
  './art/e2_03_04.jpg',
  './art/e2_03_05.jpg',
  './art/e2_03_06.jpg',
  './art/e2_03_07.jpg',
  './art/e2_04_01.jpg',
  './art/e2_04_02.jpg',
  './art/e2_04_03.jpg',
  './art/e2_04_04.jpg',
  './art/e2_04_05.jpg',
  './art/e2_04_06.jpg',
  './art/e2_04_07.jpg',
  './art/e2_05_01.jpg',
  './art/e2_05_02.jpg',
  './art/e2_05_03.jpg',
  './art/e2_05_04.jpg',
  './art/e2_05_05.jpg',
  './art/e2_05_06.jpg',
  './art/e2_05_07.jpg',
  './art/e2_06_01.jpg',
  './art/e2_06_02.jpg',
  './art/e2_06_03.jpg',
  './art/e2_06_04.jpg',
  './art/e2_06_05.jpg',
  './art/e2_06_06.jpg',
  './art/e2_06_07.jpg',
  './art/e2_07_01.jpg',
  './art/e2_07_02.jpg',
  './art/e2_07_03.jpg',
  './art/e2_07_04.jpg',
  './art/e2_07_05.jpg',
  './art/e2_07_06.jpg',
  './art/e2_07_07.jpg',
  './art/e2_08_01.jpg',
  './art/e2_08_02.jpg',
  './art/e2_08_03.jpg',
  './art/e2_08_04.jpg',
  './art/e2_08_05.jpg',
  './art/e2_08_06.jpg',
  './art/e2_08_07.jpg',
  './art/e3_01_01.jpg',
  './art/e3_01_02.jpg',
  './art/e3_01_03.jpg',
  './art/e3_01_04.jpg',
  './art/e3_01_05.jpg',
  './art/e3_01_06.jpg',
  './art/e3_01_07.jpg',
  './art/e3_02_01.jpg',
  './art/e3_02_02.jpg',
  './art/e3_02_03.jpg',
  './art/e3_02_04.jpg',
  './art/e3_02_05.jpg',
  './art/e3_02_06.jpg',
  './art/e3_02_09.jpg',
  './art/e3_02_07.jpg',
  './art/e3_02_08.jpg',
  './art/e3_03_01.jpg',
  './art/e3_03_02.jpg',
  './art/e3_03_03.jpg',
  './art/e3_03_04.jpg',
  './art/e3_03_05.jpg',
  './art/e3_03_06.jpg',
  './art/e3_03_07.jpg',
  './art/e3_03_08.jpg',
  './art/e3_03_09.jpg',
  './art/e3_03_10.jpg',
  './art/e3_04_01.jpg',
  './art/e3_04_02.jpg',
  './art/e3_04_03.jpg',
  './art/e3_04_04.jpg',
  './art/e3_04_05.jpg',
  './art/e3_04_06.jpg',
  './art/e3_04_07.jpg',
  './art/e3_04_08.jpg',
  './art/e3_04_09.jpg',
  './art/e3_05_01.jpg',
  './art/e3_05_02.jpg',
  './art/e3_05_03.jpg',
  './art/e3_05_04.jpg',
  './art/e3_05_05.jpg',
  './art/e3_05_06.jpg',
  './art/e3_05_07.jpg',
  './art/e3_05_08.jpg',
  './art/e3_05_09.jpg',
  './art/e3_06_01.jpg',
  './art/e3_06_02.jpg',
  './art/e3_06_03.jpg',
  './art/e3_06_04.jpg',
  './art/e3_06_05.jpg',
  './art/e3_06_06.jpg',
  './art/e3_06_07.jpg',
  './art/e3_06_08.jpg',
  './art/e3_07_01.jpg',
  './art/e3_07_02.jpg',
  './art/e3_07_03.jpg',
  './art/e3_07_04.jpg',
  './art/e3_07_05.jpg',
  './art/e3_07_06.jpg',
  './art/e3_07_07.jpg',
  './art/e3_07_08.jpg',
  './art/e3_08_01.jpg',
  './art/e3_08_02.jpg',
  './art/e3_08_03.jpg',
  './art/e3_08_04.jpg',
  './art/e3_08_05.jpg',
  './art/e3_08_06.jpg',
  './art/e3_08_07.jpg',
  './art/e3_08_08.jpg',
  './art/e3_08_09.jpg',
  './art/e3_09_01.jpg',
  './art/e3_09_02.jpg',
  './art/e3_09_03.jpg',
  './art/e3_09_04.jpg',
  './art/e3_09_05.jpg',
  './art/e3_09_06.jpg',
  './art/e3_09_07.jpg',
  './art/e3_09_08.jpg',
  './art/e4_01_01.jpg',
  './art/e4_01_02.jpg',
  './art/e4_01_03.jpg',
  './art/e4_01_04.jpg',
  './art/e4_01_05.jpg',
  './art/e4_01_06.jpg',
  './art/e4_01_07.jpg',
  './art/e4_01_08.jpg',
  './art/e4_02_01.jpg',
  './art/e4_02_02.jpg',
  './art/e4_02_03.jpg',
  './art/e4_02_04.jpg',
  './art/e4_02_05.jpg',
  './art/e4_02_06.jpg',
  './art/e4_02_07.jpg',
  './art/e4_02_08.jpg',
  './art/e4_03_01.jpg',
  './art/e4_03_02.jpg',
  './art/e4_03_03.jpg',
  './art/e4_03_04.jpg',
  './art/e4_03_05.jpg',
  './art/e4_03_06.jpg',
  './art/e4_03_07.jpg',
  './art/e4_03_08.jpg',
  './art/e4_04_01.jpg',
  './art/e4_04_02.jpg',
  './art/e4_04_03.jpg',
  './art/e4_04_04.jpg',
  './art/e4_04_05.jpg',
  './art/e4_04_06.jpg',
  './art/e4_04_07.jpg',
  './art/e4_04_08.jpg',
  './art/e4_05_01.jpg',
  './art/e4_05_02.jpg',
  './art/e4_05_03.jpg',
  './art/e4_05_04.jpg',
  './art/e4_05_05.jpg',
  './art/e4_05_06.jpg',
  './art/e4_05_07.jpg',
  './art/e4_05_08.jpg',
  './art/e4_06_01.jpg',
  './art/e4_06_02.jpg',
  './art/e4_06_03.jpg',
  './art/e4_06_04.jpg',
  './art/e4_06_05.jpg',
  './art/e4_06_06.jpg',
  './art/e4_06_07.jpg',
  './art/e4_06_08.jpg',
  './art/e4_07_01.jpg',
  './art/e4_07_02.jpg',
  './art/e4_07_03.jpg',
  './art/e4_07_04.jpg',
  './art/e4_07_05.jpg',
  './art/e4_07_06.jpg',
  './art/e4_07_07.jpg',
  './art/e4_07_08.jpg',
  './art/e4_08_01.jpg',
  './art/e4_08_02.jpg',
  './art/e4_08_03.jpg',
  './art/e4_08_04.jpg',
  './art/e4_08_05.jpg',
  './art/e4_08_06.jpg',
  './art/e4_08_07.jpg',
  './art/e4_08_08.jpg'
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
  // 例外：ga.js（アクセス解析の任意読み込み）は SW を介さない。
  // 本番環境にだけ置くファイルで、配布先など無い環境での 404 応答を
  // キャッシュに残したり、入口ページへの差し替えで誤動作させたりしないため。
  if (url.pathname.slice(-6) === '/ga.js') return;
  // 例外：シナリオデータ（scenario/ 配下）はネットワーク優先にする。
  // 連載の更新はシナリオの差し替えが中心で、鉄則（場面IDを変えない・消さない、
  // 追加のみ）により旧エンジンと新シナリオの混在でも壊れない設計のため、
  // ここだけは版固定の例外とする。取得できたらキャッシュも差し替える
  // （オフライン時はキャッシュから読めるようにするため）。
  if (url.pathname.indexOf('/scenario/') !== -1) {
    event.respondWith(
      fetch(event.request).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_VERSION).then(function (cache) { cache.put(event.request, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(event.request);
      })
    );
    return;
  }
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
