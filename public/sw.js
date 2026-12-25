// Service Worker for TERAPO
// Version: 2026.12.25.2
const CACHE_NAME = 'teranago-sns-v20261225-2';
const IMAGE_CACHE_NAME = 'teranago-image-cache-v20261225-2';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json'
];

// 画像・メディアファイル判定（チャット写真、サムネイル、スタンプ、アバター、添付画像等）
function isMediaRequest(requestUrl) {
  const url = requestUrl.toLowerCase();
  return (
    url.includes('/bulletinsfiles/') ||
    url.includes('/uploads/') ||
    url.includes('/external-files/') ||
    url.includes('/stamps') ||
    /\.(png|jpe?g|webp|gif|svg|ico)(\?.*)?$/i.test(url)
  );
}

// Install event
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const asset of ASSETS_TO_CACHE) {
        try {
          await cache.add(asset);
        } catch (e) {
          // キャッシュ失敗は無視してSWインストールを完了させる
        }
      }
    })
  );
});

// 旧環境（管理者専用の開発・評価環境）判定
function isStagingSwHost() {
  const host = (self.location.hostname || '').toLowerCase();
  const pathname = self.location.pathname || '';
  return host === 'micchy-ken.github.io' || pathname === '/teranago-sns-new' || pathname.startsWith('/teranago-sns-new/');
}

// 旧環境に残っているPush購読をService Worker側から自動解除
async function unsubscribeStagingPushInSw() {
  if (!isStagingSwHost()) return;
  try {
    if (self.registration && self.registration.pushManager) {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
      }
    }
  } catch (e) {
    // ignore
  }
}

// Activate event
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cache) => {
            if (cache !== CACHE_NAME && cache !== IMAGE_CACHE_NAME) {
              return caches.delete(cache);
            }
          })
        );
      }),
      unsubscribeStagingPushInSw()
    ]).then(() => self.clients.claim())
  );
});

// Fetch event
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }

  const reqUrl = event.request.url;

  // 1. 認証トークン付き、またはクロスオリジンのNAS配信ファイル（/uploads/, /api/, /bulletinsfiles/, /external-files/）は
  // Service Workerのopaqueキャッシュで401/404エラー応答が永続汚染されるのを防ぐため、ブラウザ標準キャッシュへ委譲する
  const isCrossOrigin = (() => {
    try {
      return new URL(reqUrl).origin !== self.location.origin;
    } catch {
      return false;
    }
  })();

  if (
    /[?&]token=/i.test(reqUrl) ||
    (isCrossOrigin && (
      reqUrl.includes('/uploads/') ||
      reqUrl.includes('/bulletinsfiles/') ||
      reqUrl.includes('/external-files/') ||
      reqUrl.includes('/api/')
    ))
  ) {
    return;
  }

  // 2. 同一オリジンの静的画像（デフォルトスタンプ、PWAアイコン等）
  // -> Cache-First 戦略: 正常レスポンス (HTTP 200) のみキャッシュ保存
  if (isMediaRequest(reqUrl)) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (imageCache) => {
        const cachedResponse = await imageCache.match(event.request);
        if (cachedResponse) {
          return cachedResponse;
        }

        try {
          const networkResponse = await fetch(event.request);
          // 正常レスポンス (status === 200 かつ opaque でない) のみキャッシュ保存し、エラー応答の汚染を防止
          if (networkResponse && networkResponse.status === 200 && networkResponse.type !== 'opaque') {
            imageCache.put(event.request, networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch (fetchErr) {
          if (cachedResponse) return cachedResponse;
          throw fetchErr;
        }
      })
    );
    return;
  }

  // 2. その他のAPIリクエスト (JSONデータ等) はキャッシュせず常に最新通信
  if (reqUrl.includes('/api/')) {
    return;
  }

  // 3. 一般アセット (HTML, CSS, JS等) -> Network First with Cache Fallback
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return response;
      })
      .catch(() => {
        return caches.match(event.request).then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }
          if (event.request.headers.get('accept')?.includes('text/html')) {
            return caches.match('./index.html');
          }
        });
      })
  );
});

// ==========================================
// Web Push Notification Events
// ==========================================

// 並行稼働中のSNSフロントエンドURLかどうかを判定（別サイトからの通知でも受信端末の購読サイトで開くため）
const KNOWN_SNS_HOSTS = new Set([
  'teranago-sns.github.io',
  'micchy-ken.github.io',
  'localhost',
  '127.0.0.1'
]);

function isSnsAppUrl(parsedUrl) {
  const host = (parsedUrl.hostname || '').toLowerCase();
  const selfHost = (self.location.hostname || '').toLowerCase();
  return (
    host === selfHost ||
    KNOWN_SNS_HOSTS.has(host) ||
    host.endsWith('.run.app')
  );
}

// URL解決ヘルパー (GitHub Pages等のサブディレクトリスコープ＆並行稼働サイト自動補正に対応)
function resolveSwUrl(rawUrl) {
  const defaultScope = self.registration.scope || './';
  if (!rawUrl || rawUrl === '/' || rawUrl === './') {
    return defaultScope;
  }

  try {
    const scopeUrl = new URL(self.registration.scope);
    let scopePath = scopeUrl.pathname;
    if (!scopePath.endsWith('/')) {
      scopePath += '/';
    }

    // GitHub Pagesなどの特定リポジトリ名対応
    if ((self.location.pathname === '/po' || self.location.pathname.startsWith('/po/')) && !scopePath.startsWith('/po/')) {
      scopePath = '/po/';
    } else if (self.location.pathname.includes('/teranago-sns-new') && !scopePath.includes('/teranago-sns-new/')) {
      scopePath = '/teranago-sns-new/';
    }

    const baseForResolve = new URL(scopePath, self.location.origin).href;

    // 絶対URLの場合：SNSフロントエンド同士（旧サイト ⇔ 新本番）のリンクは受信側自身のサイトURLへ自動差し替え
    if (/^https?:\/\//i.test(rawUrl)) {
      const parsed = new URL(rawUrl);
      if (!isSnsAppUrl(parsed)) {
        // 外部URLやNAS画像URLなどはそのまま保持
        return rawUrl;
      }

      let relPath = parsed.pathname || '';
      if (relPath === '/po' || relPath.startsWith('/po/')) {
        relPath = relPath.replace(/^\/po\/?/, '');
      } else if (relPath === '/teranago-sns-new' || relPath.startsWith('/teranago-sns-new/')) {
        relPath = relPath.replace(/^\/teranago-sns-new\/?/, '');
      } else if (scopePath !== '/' && relPath.startsWith(scopePath)) {
        relPath = relPath.slice(scopePath.length);
      } else {
        relPath = relPath.replace(/^\/+/, '');
      }

      const target = new URL(relPath, baseForResolve);
      target.search = parsed.search;
      target.hash = parsed.hash;
      return target.href;
    }

    let subPath = rawUrl;
    if (subPath.startsWith('/')) {
      if (scopePath !== '/' && subPath.startsWith(scopePath)) {
        return new URL(subPath, self.location.origin).href;
      }
      subPath = subPath.replace(/^\/+/, '');
    } else if (subPath.startsWith('./')) {
      subPath = subPath.replace(/^\.\/+/, '');
    }

    return new URL(subPath, baseForResolve).href;
  } catch (e) {
    return defaultScope;
  }
}

// 安否確認通知かどうかを判定（緊急通知のため手動で閉じるまで表示を維持する対象）
function isSafetyConfirmationNotification(payload, notificationData) {
  const tag = String((payload && payload.tag) || (notificationData && notificationData.tag) || '').toLowerCase();
  if (tag.startsWith('safety_') || tag.startsWith('safety-')) {
    return true;
  }
  const data = (payload && payload.data) || (notificationData && notificationData.data) || {};
  if (data && (data.tab === 'safety_confirmation' || Boolean(data.safetyEventId))) {
    return true;
  }
  const urlStr = String((payload && payload.url) || (data && data.url) || '');
  if (/[?&](tab=safety_confirmation|safetyEventId=)/i.test(urlStr)) {
    return true;
  }
  return false;
}

// Push Event: バックグラウンドでの通知受信
self.addEventListener('push', (event) => {
  // 旧環境（開発・評価用）では通知重複防止のため一切表示せず購読を自動解除
  if (isStagingSwHost()) {
    event.waitUntil(unsubscribeStagingPushInSw());
    return;
  }

  const defaultScope = self.registration.scope || './';
  const defaultIcon = resolveSwUrl('icon.svg');

  let notificationData = {
    title: 'TERAPO 新着通知',
    body: '新しい連絡があります。',
    icon: defaultIcon,
    badge: defaultIcon,
    data: { url: defaultScope },
    tag: 'notif_' + Date.now(),
    requireInteraction: false,
    renotify: true,
    silent: false,
    timestamp: Date.now(),
  };

  let payload = null;
  if (event.data) {
    try {
      payload = event.data.json();
      const rawUrl = payload.url || (payload.data && payload.data.url) || defaultScope;
      const targetUrl = resolveSwUrl(rawUrl);

      notificationData = {
        title: payload.title || notificationData.title,
        body: payload.body || notificationData.body,
        icon: payload.icon ? resolveSwUrl(payload.icon) : defaultIcon,
        badge: payload.badge ? resolveSwUrl(payload.badge) : defaultIcon,
        data: {
          ...(payload.data || {}),
          url: targetUrl,
          receivedAt: Date.now()
        },
        tag: payload.tag || ('notif_' + Date.now()),
        // 通常通知はOS標準時間で自動で引っ込むようにし、安否確認通知のみ手動で閉じるまで維持する
        requireInteraction: false,
        renotify: payload.renotify !== undefined ? !!payload.renotify : true,
        silent: false,
        timestamp: payload.timestamp || Date.now(),
        vibrate: [300, 150, 300, 150, 300],
      };
    } catch (e) {
      notificationData.body = event.data.text();
    }
  }

  const isSafetyNotification = isSafetyConfirmationNotification(payload, notificationData);
  notificationData.requireInteraction = isSafetyNotification;

  // アクティブなクライアントタブへ即時メッセージを中継
  const notifyClientsPromise = clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
    clientList.forEach((client) => {
      client.postMessage({
        type: 'PUSH_NOTIFICATION_RECEIVED',
        notification: notificationData,
        payload: payload
      });
    });
  }).catch(() => {});

  const showNotificationPromise = self.registration.getNotifications({ tag: notificationData.tag }).then((existingNotifications) => {
    const isChat = notificationData.tag && notificationData.tag.startsWith('chat-');
    const hasExisting = existingNotifications && existingNotifications.length > 0;

    let finalTitle = notificationData.title;
    let finalRenotify = notificationData.renotify;
    let finalSilent = notificationData.silent || false;
    let finalVibrate = [300, 150, 300, 150, 300];
    let msgCount = 1;

    if (hasExisting) {
      const existingData = existingNotifications[0].data || {};
      msgCount = (existingData.messageCount || 1) + 1;

      if (isChat) {
        finalRenotify = false;
        finalSilent = true;
        finalVibrate = [];
        if (!finalTitle.includes(`[${msgCount}件`)) {
          finalTitle = `${finalTitle.replace(/\s*\[\d+件\]$/, '')} [${msgCount}件]`;
        }
      } else if (notificationData.renotify === false) {
        finalRenotify = false;
        finalSilent = true;
        finalVibrate = [];
      }
    }

    notificationData.data.messageCount = msgCount;

    const showOptions = {
      body: notificationData.body,
      icon: notificationData.icon,
      badge: notificationData.badge,
      data: notificationData.data,
      tag: notificationData.tag,
      requireInteraction: notificationData.requireInteraction,
      renotify: finalRenotify,
      silent: finalSilent,
      timestamp: notificationData.timestamp,
      vibrate: finalVibrate,
    };

    // Windows環境では actions ボタン付き通知が自動で引っ込みにくくなるため、
    // 手動操作を求める安否確認通知のみ actions を付与する（通常通知は本体クリックで開く）
    if (notificationData.requireInteraction) {
      showOptions.actions = [
        { action: 'open', title: '確認する' },
        { action: 'close', title: '閉じる' }
      ];
    }

    return self.registration.showNotification(finalTitle, showOptions);
  });

  event.waitUntil(Promise.all([showNotificationPromise, notifyClientsPromise]));
});

// Notification Click Event: 通知タップ時の挙動
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'close') {
    return;
  }

  const rawUrl = (event.notification.data && event.notification.data.url) ? event.notification.data.url : (event.notification.url || '');
  const targetUrl = resolveSwUrl(rawUrl);

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      // 既に開いているタブがあればフォーカスしてメッセージ送信＆遷移
      for (const client of clientList) {
        if ('focus' in client) {
          if (client.url.startsWith(self.registration.scope) || client.url.includes(self.location.origin)) {
            await client.focus();
            client.postMessage({
              type: 'NOTIFICATION_NAVIGATE',
              url: targetUrl
            });
            if ('navigate' in client && targetUrl) {
              try {
                await client.navigate(targetUrl);
              } catch (e) {
                // navigate非対応または同一URL時は無視
              }
            }
            return;
          }
        }
      }
      // 新しいウィンドウ/PWA画面を開く
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
