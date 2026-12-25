/**
 * Web Push Notification Utilities for Mobile & Desktop PWA
 */

import { API_BASE_URL } from '../config/api';
import { isStagingDevEnvironment } from '../config/appEnvironment';
import { resolveNotificationUrl } from './urlParams';

const PUSH_EXPLICIT_UNSUBSCRIBED_KEY = 'teranago_push_explicit_unsubscribed';

function isPushExplicitlyUnsubscribed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(PUSH_EXPLICIT_UNSUBSCRIBED_KEY) === 'true';
  } catch {
    return false;
  }
}

function setPushExplicitlyUnsubscribed(unsubscribed: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (unsubscribed) {
      localStorage.setItem(PUSH_EXPLICIT_UNSUBSCRIBED_KEY, 'true');
    } else {
      localStorage.removeItem(PUSH_EXPLICIT_UNSUBSCRIBED_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

// Helper to convert base64 url-safe string to Uint8Array for VAPID key
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBuffersEqual(a: ArrayBuffer | null, b: ArrayBuffer | null): boolean {
  if (!a || !b) return false;
  if (a.byteLength !== b.byteLength) return false;
  const viewA = new Uint8Array(a);
  const viewB = new Uint8Array(b);
  for (let i = 0; i < viewA.length; i++) {
    if (viewA[i] !== viewB[i]) return false;
  }
  return true;
}

function withTimeout<T>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> {
  let timer: any;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMessage)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

export interface DeviceInfo {
  type: 'ios' | 'android' | 'windows' | 'mac' | 'linux' | 'other';
  deviceLabel: string;
  browserLabel: string;
  isStandalone: boolean;
  modeLabel: string;
  summary: string;
  advice?: string;
}

export interface PushStatus {
  isSupported: boolean;
  permission: NotificationPermission;
  isSubscribed: boolean;
  subscriptionCount?: number;
  isStandalone: boolean;
  isIOS: boolean;
  inIframe: boolean;
  currentDevice?: DeviceInfo;
  isStagingDisabled?: boolean;
}

export function getCurrentDeviceInfo(): DeviceInfo {
  if (typeof window === 'undefined') {
    return {
      type: 'other',
      deviceLabel: '不明な端末',
      browserLabel: 'ブラウザ',
      isStandalone: false,
      modeLabel: '通常ブラウザ',
      summary: '端末 (ブラウザ)',
    };
  }

  const ua = navigator.userAgent;
  const isStandalone = isPWAStandalone();
  const isIOS = isIOSDevice();
  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua) && !isIOS;
  const isLinux = /Linux/i.test(ua) && !isAndroid;

  let type: DeviceInfo['type'] = 'other';
  let deviceLabel = 'PC / 端末';
  if (isIOS) {
    type = 'ios';
    deviceLabel = /iPad/.test(ua) ? 'iPad' : 'iPhone';
  } else if (isAndroid) {
    type = 'android';
    deviceLabel = 'Android スマートフォン';
  } else if (isWindows) {
    type = 'windows';
    deviceLabel = 'Windows PC';
  } else if (isMac) {
    type = 'mac';
    deviceLabel = 'Mac';
  } else if (isLinux) {
    type = 'linux';
    deviceLabel = 'Linux PC';
  }

  let browserLabel = 'ブラウザ';
  if (/Edg\//i.test(ua)) browserLabel = 'Edge';
  else if (/Chrome\//i.test(ua)) browserLabel = 'Chrome';
  else if (/Firefox\//i.test(ua)) browserLabel = 'Firefox';
  else if (/Safari\//i.test(ua)) browserLabel = 'Safari';

  const modeLabel = isStandalone ? 'ホーム画面PWAアプリ' : '通常ブラウザ';
  const summary = `${deviceLabel} (${browserLabel}${isStandalone ? '・PWA' : ''})`;

  let advice: string | undefined;
  if (isIOS && !isStandalone) {
    advice = 'iPhone / iPad では、Safari共有メニュー [↑] から「ホーム画面に追加」したアイコンから起動することで、通知が消えにくく安定して受信できます。';
  } else if (isStandalone) {
    advice = 'ホーム画面PWAアプリとして起動中（バックグラウンド通知の待受に最適な環境です）。';
  }

  return {
    type,
    deviceLabel,
    browserLabel,
    isStandalone,
    modeLabel,
    summary,
    advice,
  };
}

export function isPushNotificationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch (e) {
    return true;
  }
}

export function isPWAStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true ||
    document.referrer.includes('android-app://')
  );
}

export function isIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export async function getOrRegisterSW(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  // 既存の登録をチェック
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    if (regs && regs.length > 0) {
      const activeReg = regs.find((r) => r.active || r.waiting || r.installing);
      if (activeReg) return activeReg;
    }
  } catch (e) {
    console.warn('[Push] Error getting SW registrations:', e);
  }

  // ViteのBASE_URLと相対パスの候補URLリストを作成
  const baseUrl = import.meta.env.BASE_URL || './';
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';

  const candidateUrls = [
    `${cleanBase}sw.js`,
    './sw.js',
    'sw.js',
    '/sw.js',
  ];

  const uniqueUrls = Array.from(new Set(candidateUrls));
  let lastError: any = null;

  for (const scriptUrl of uniqueUrls) {
    try {
      const reg = await navigator.serviceWorker.register(scriptUrl);
      if (reg) {
        console.log(`[Push] ServiceWorker registered successfully with '${scriptUrl}'`);
        return reg;
      }
    } catch (e: any) {
      lastError = e;
      console.warn(`[Push] SW register attempt failed for '${scriptUrl}':`, e);
    }
  }

  if (lastError) {
    throw lastError;
  }

  return null;
}

/**
 * 安全にJSONレスポンスをパースするヘルパー（HTMLエラーページの例外を防止）
 */
async function parseJsonResponse(res: Response): Promise<any> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text().catch(() => '');

  if (!contentType.includes('application/json') || text.trim().startsWith('<')) {
    throw new Error(
      `APIサーバーからの応答がJSON形式ではありませんでした (HTTP ${res.status})。API_BASE_URL (${API_BASE_URL}) またはバックエンドサーバーの稼働状況をご確認ください。`
    );
  }

  try {
    return JSON.parse(text);
  } catch (e: any) {
    throw new Error(`JSON解析エラー: ${e.message}`);
  }
}

/**
 * 旧環境（開発・評価環境 micchy-ken.github.io）に残っている Web Push 購読をブラウザ・サーバー双方から自動解除
 */
export async function cleanupStagingPushSubscription(userId?: string): Promise<void> {
  if (!isStagingDevEnvironment() || !isPushNotificationSupported()) {
    return;
  }

  try {
    const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
    for (const reg of registrations) {
      const sub = await reg.pushManager?.getSubscription().catch(() => null);
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        if (endpoint) {
          fetch(`${API_BASE_URL}/push/unsubscribe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpoint,
              userId: userId ? String(userId) : undefined,
            }),
          }).catch(() => {});
        }
      }
    }
  } catch (e) {
    console.warn('[Push] Staging cleanup error:', e);
  }
}

/**
 * 本番環境ログイン起動時のサイレント再同期（NAS側の一括リセット後も通知許可済み端末を自動復旧）
 */
export async function syncProductionPushSubscriptionSilently(userId: string): Promise<void> {
  if (!userId || !isPushNotificationSupported()) return;

  if (isStagingDevEnvironment()) {
    await cleanupStagingPushSubscription(userId);
    return;
  }

  if (Notification.permission !== 'granted' || isPushExplicitlyUnsubscribed()) {
    return;
  }

  try {
    const registration = await getOrRegisterSW();
    if (!registration) return;

    let subscription = await registration.pushManager.getSubscription().catch(() => null);
    if (!subscription) {
      const keyRes = await withTimeout(
        fetch(`${API_BASE_URL}/push/vapid-public-key`),
        4000,
        'VAPIDキー取得タイムアウト'
      );
      if (keyRes.ok) {
        const keyData = await parseJsonResponse(keyRes);
        if (keyData?.publicKey) {
          const convertedKey = urlBase64ToUint8Array(keyData.publicKey);
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: convertedKey,
          });
        }
      }
    }

    if (subscription) {
      await fetch(`${API_BASE_URL}/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: String(userId),
          subscription: subscription.toJSON(),
          userAgent: navigator.userAgent,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
        }),
      }).catch(() => {});
    }
  } catch (e) {
    console.warn('[Push] Silent production sync skipped:', e);
  }
}

/**
 * 端末のPush通知状態を取得
 */
export async function getPushNotificationStatus(userId?: string): Promise<PushStatus> {
  const isSupported = isPushNotificationSupported();
  const isStandalone = isPWAStandalone();
  const isIOS = isIOSDevice();
  const inIframe = isInIframe();

  // 旧環境（開発・評価用）では重複防止のためWeb Pushを完全停止し、残存購読も自動解除
  if (isStagingDevEnvironment()) {
    await cleanupStagingPushSubscription(userId);
    return {
      isSupported,
      permission: isSupported ? Notification.permission : 'default',
      isSubscribed: false,
      subscriptionCount: 0,
      isStandalone,
      isIOS,
      inIframe,
      currentDevice: getCurrentDeviceInfo(),
      isStagingDisabled: true,
    };
  }

  if (!isSupported) {
    return {
      isSupported: false,
      permission: 'default',
      isSubscribed: false,
      isStandalone,
      isIOS,
      inIframe,
    };
  }

  const permission = Notification.permission;
  const explicitlyUnsubscribed = isPushExplicitlyUnsubscribed();
  let isSubscribed = false;

  try {
    const registration = await getOrRegisterSW();
    if (registration) {
      const subscription = await registration.pushManager.getSubscription().catch(() => null);
      isSubscribed = !!subscription;
    }
  } catch (e) {
    console.warn('[Push] Error checking subscription:', e);
  }

  let subscriptionCount = 0;
  if (userId) {
    try {
      const res = await withTimeout(
        fetch(`${API_BASE_URL}/push/status/${encodeURIComponent(userId)}`),
        3000,
        'ステータス通信タイムアウト'
      );
      if (res.ok) {
        const data = await parseJsonResponse(res);
        subscriptionCount = data.subscriptionCount || 0;
      }
    } catch (e) {
      // ignore
    }

    // 自己修復 & 再同期:
    // 通知権限が「許可（granted）」かつユーザーが明示的に解除していない場合のみ実行
    if (permission === 'granted' && userId && !explicitlyUnsubscribed) {
      try {
        const registration = await getOrRegisterSW();
        if (registration) {
          let subscription = await registration.pushManager.getSubscription().catch(() => null);

          // 1. ブラウザのPush購読が失効・消失していた場合、通知許可がgrantedなら自動再購読
          if (!subscription) {
            try {
              const keyRes = await withTimeout(
                fetch(`${API_BASE_URL}/push/vapid-public-key`),
                4000,
                'VAPIDキー取得タイムアウト'
              );
              if (keyRes.ok) {
                const keyData = await parseJsonResponse(keyRes);
                if (keyData?.publicKey) {
                  const convertedKey = urlBase64ToUint8Array(keyData.publicKey);
                  subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: convertedKey
                  });
                  console.log('[Push Auto-Heal] Re-subscribed lost push subscription silently.');
                }
              }
            } catch (reSubErr) {
              console.warn('[Push Auto-Heal] Silent re-subscribe error:', reSubErr);
            }
          }

          // 2. 購読が存在する場合、サーバーに最新状態を同期（失効していたら再登録、既存なら最終アクティブ更新）
          if (subscription) {
            isSubscribed = true;
            try {
              const syncRes = await withTimeout(
                fetch(`${API_BASE_URL}/push/subscribe`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    userId: String(userId),
                    subscription: subscription.toJSON(),
                    userAgent: navigator.userAgent,
                    origin: typeof window !== 'undefined' ? window.location.origin : undefined,
                  }),
                }),
                4000,
                '同期タイムアウト'
              );
              if (syncRes.ok) {
                const syncData = await parseJsonResponse(syncRes).catch(() => null);
                if (syncData && typeof syncData.count === 'number') {
                  subscriptionCount = syncData.count;
                }
                console.log('[Push Auto-Heal] Successfully synced/kept-alive subscription on server.');
              }
            } catch {
              // ignore sync failure
            }
          }
        }
      } catch (e) {
        console.warn('[Push Auto-Heal] General auto-heal error:', e);
      }
    }
  }

  const currentDevice = getCurrentDeviceInfo();

  return {
    isSupported,
    permission,
    isSubscribed,
    subscriptionCount,
    isStandalone,
    isIOS,
    inIframe,
    currentDevice,
    isStagingDisabled: false,
  };
}

/**
 * Push通知を有効化（パーミッション取得 + VAPID購読登録）
 */
export async function subscribeToPushNotifications(
  userId: string,
  onProgress?: (stepMsg: string) => void
): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  if (isStagingDevEnvironment()) {
    await cleanupStagingPushSubscription(userId);
    return {
      success: false,
      error: '開発・評価環境では通知重複防止のため Web Push 通知を停止しています。本番サイト（TERAPO）から有効にしてください。',
    };
  }

  const inIframe = isInIframe();

  if (!isPushNotificationSupported()) {
    if (isIOSDevice() && !isPWAStandalone()) {
      return {
        success: false,
        error: 'iPhone/iPadでは、Safariの「共有」メニューから「ホーム画面に追加」したPWAアプリ内から通知を有効にする必要があります。',
      };
    }
    return {
      success: false,
      error: 'お使いのブラウザ環境はWeb Push通知に対応していません。',
    };
  }

  try {
    // ステップ1: 環境チェック
    onProgress?.('📍 [1/5] 動作環境の検証中...');
    if (inIframe && Notification.permission === 'default') {
      console.warn('[Push] Warning: Running inside iFrame while permission is default');
    }

    // ステップ2: パーミッション取得
    onProgress?.('📍 [2/5] 通知許可ポップアップのダイアログ要求中...');
    let permission = Notification.permission;
    if (permission === 'default') {
      try {
        permission = await withTimeout(
          Notification.requestPermission(),
          7000,
          '通知ダイアログの許可に応答がありませんでした。プレビュー画面（iFrame）内でお試しの場合は、画面右上の「新しいタブで開く」アイコンを押して別タブでお試しください。'
        );
      } catch (permErr: any) {
        if (inIframe) {
          throw new Error('iFrame（画面枠内）ではブラウザの通知許可ダイアログが拒否・ブロックされました。画面右上の「新しいタブで開く」を押して別タブでアクセスし直してください。');
        }
        throw permErr;
      }
    }

    if (permission !== 'granted') {
      return {
        success: false,
        error: '通知の許可が得られませんでした（ブロック中）。ブラウザのアドレスバー左側の鍵アイコン等から通知を「許可」に変更してください。',
      };
    }

    // ステップ3: VAPID公開鍵取得
    onProgress?.('📍 [3/5] サーバーからVAPID公開鍵を取得中...');
    const keyRes = await withTimeout(
      fetch(`${API_BASE_URL}/push/vapid-public-key`),
      5000,
      'サーバーからVAPID公開鍵の取得でタイムアウトしました。'
    );

    const keyData = await parseJsonResponse(keyRes).catch((err) => {
      if (!keyRes.ok) throw err;
      return null;
    });

    if (!keyRes.ok || !keyData) {
      throw new Error(keyData?.error || `サーバーからVAPID公開鍵を取得できませんでした (HTTP ${keyRes.status})。`);
    }

    const { publicKey } = keyData;
    if (!publicKey) {
      throw new Error('有効なVAPID公開鍵がサーバーから返されませんでした。');
    }

    // ステップ4: Service Worker 登録と接続
    onProgress?.('📍 [4/5] Service Worker (/sw.js) の起動とPushManager準備中...');
    let registration = await getOrRegisterSW();
    if (!registration) {
      throw new Error('Service Worker (/sw.js) の起動準備に失敗しました。ページを再読み込みしてお試しください。');
    }

    // 既存の購読があれば再取得（キー不一致があれば再登録）、なければ新規作成
    onProgress?.('📍 [5/5] 暗号化キーの生成と通知エンドポイント登録中...');
    const convertedVapidKey = urlBase64ToUint8Array(publicKey);
    let subscription = await registration.pushManager.getSubscription().catch(() => null);

    if (subscription) {
      const existingAppKey = subscription.options?.applicationServerKey;
      if (existingAppKey && !arrayBuffersEqual(existingAppKey, convertedVapidKey.buffer)) {
        console.log('[Push] Unsubscribing outdated subscription with mismatched VAPID key...');
        await subscription.unsubscribe().catch(() => null);
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await withTimeout(
        registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: convertedVapidKey,
        }),
        8000,
        'プッシュ通知サーバー(FCM/APNs)への登録通信でタイムアウトしました。ネットワークやVPN制限をご確認ください。'
      );
    }

    // ステップ5: サーバーへ購読情報の保存
    const subRes = await withTimeout(
      fetch(`${API_BASE_URL}/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: String(userId),
          subscription: subscription.toJSON(),
          userAgent: navigator.userAgent,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
        }),
      }),
      5000,
      'サーバーへの通知端末登録でタイムアウトしました。'
    );

    const subData = await parseJsonResponse(subRes).catch((err) => {
      if (!subRes.ok) throw err;
      return null;
    });

    if (!subRes.ok) {
      throw new Error(subData?.error || `サーバーへの通知購読登録に失敗しました (HTTP ${subRes.status})。`);
    }

    // 明示的解除フラグをクリアして自動維持を再開
    setPushExplicitlyUnsubscribed(false);

    return {
      success: true,
      message: '🎉 この端末へのリアルタイム・プッシュ通知を有効にしました！',
    };
  } catch (err: any) {
    console.error('[Push] Subscribe failed:', err);
    return {
      success: false,
      error: err.message || '通知の登録処理中にエラーが発生しました。',
    };
  }
}

/**
 * Push通知を解除
 */
export async function unsubscribeFromPushNotifications(userId?: string): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  // 解除直後の自動修復(Auto-Heal)による再登録を防止するため先にオプトアウトフラグを保存
  setPushExplicitlyUnsubscribed(true);

  if (!isPushNotificationSupported()) {
    return { success: true };
  }

  try {
    const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
    const endpointsToRemove = new Set<string>();

    for (const reg of registrations) {
      const sub = await reg.pushManager?.getSubscription().catch(() => null);
      if (sub) {
        if (sub.endpoint) endpointsToRemove.add(sub.endpoint);
        await sub.unsubscribe().catch(() => {});
      }
    }

    for (const endpoint of endpointsToRemove) {
      await fetch(`${API_BASE_URL}/push/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint,
          userId: userId ? String(userId) : undefined,
        }),
      }).catch(() => {});
    }

    return {
      success: true,
      message: '通知の購読を解除しました。',
    };
  } catch (err: any) {
    console.error('[Push] Unsubscribe error:', err);
    return {
      success: false,
      error: err.message || '通知の解除に失敗しました。',
    };
  }
}

/**
 * テスト通知を自分宛てに送信
 */
export async function sendTestPushNotification(userId: string): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE_URL}/push/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: String(userId) }),
    });

    const data = await parseJsonResponse(res);
    if (!res.ok) {
      throw new Error(data?.error || `テスト通知の送信に失敗しました (HTTP ${res.status})。`);
    }

    return {
      success: true,
      message: data.message || 'テスト通知を送信しました。数秒以内に通知が表示されます。',
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'テスト通知送信中にエラーが発生しました。',
    };
  }
}

/**
 * 汎用プッシュ通知トリガー (高優先度 & リトライ機能付き)
 */
export async function triggerPushNotification(params: {
  targetUserId?: string;
  targetUserIds?: string[];
  excludeUserId?: string;
  title: string;
  body: string;
  url?: string;
  includeUrl?: boolean;
  tag?: string;
  requireInteraction?: boolean;
  renotify?: boolean;
  silent?: boolean;
  data?: any;
}): Promise<void> {
  const includeUrl = params.includeUrl !== false;
  const normalizedUrl = includeUrl ? resolveNotificationUrl(params.url) : '';
  const payload = {
    ...params,
    url: normalizedUrl,
    requireInteraction: params.requireInteraction !== undefined ? params.requireInteraction : false,
    renotify: params.renotify,
    silent: params.silent,
    data: {
      ...(params.data || {}),
      url: normalizedUrl,
    }
  };

  // 確実な配信のためのリトライ (最大2回)
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const res = await fetch(`${API_BASE_URL}/push/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        return;
      }
    } catch (err) {
      if (attempt === 2) {
        console.warn('[Push] Failed to trigger notification after retries:', err);
      } else {
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  }
}

export interface PushDiagnosticReport {
  isHttps: boolean;
  isTopWindow: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: NotificationPermission;
  isIOS: boolean;
  isStandalone: boolean;
  vapidApiOk: boolean;
  swActive: boolean;
  swErrorDetails?: string;
  recommendations: string[];
}

export async function runPushDiagnostics(): Promise<PushDiagnosticReport> {
  const isHttps = typeof window !== 'undefined' && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const isTopWindow = typeof window !== 'undefined' && window.self === window.top;
  const hasServiceWorker = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const hasPushManager = typeof window !== 'undefined' && 'PushManager' in window;
  const hasNotification = typeof window !== 'undefined' && 'Notification' in window;
  const permission = hasNotification ? Notification.permission : 'default';
  const isIOS = isIOSDevice();
  const isStandalone = isPWAStandalone();

  let vapidApiOk = false;
  try {
    const res = await withTimeout(fetch(`${API_BASE_URL}/push/vapid-public-key`), 3000, 'timeout');
    if (res.ok) {
      const data = await res.json();
      vapidApiOk = !!data.publicKey;
    }
  } catch (e) {
    vapidApiOk = false;
  }

  let swActive = false;
  let swErrorDetails = '';
  if (hasServiceWorker) {
    try {
      const reg = await getOrRegisterSW();
      swActive = !!reg;
    } catch (e: any) {
      swActive = false;
      swErrorDetails = e.name ? `${e.name}: ${e.message}` : String(e);
      console.warn('[Push Diagnostics] SW Register failed:', e);
    }
  } else {
    swErrorDetails = 'お使いのブラウザはServiceWorkerに対応していません。';
  }

  const recommendations: string[] = [];

  if (!isTopWindow) {
    recommendations.push('【重要】現在はプレビュー画面（iFrame枠内）で動作しています。iFrame内ではブラウザのセキュリティ制限により「通知の許可ポップアップ」がブロックされ応答不能になる場合があります。画面右上の「新しいタブで開く」を押して直接アプリを開いてからお試しください。');
  }

  if (isIOS && !isStandalone) {
    recommendations.push('iPhone / iPad をご利用の場合は、Safari下部の共有ボタン [↑] から「ホーム画面に追加」を実行し、ホーム画面のアイコンから起動した状態で「通知を有効にする」を押してください。');
  }

  if (permission === 'denied') {
    recommendations.push('ブラウザで本サイトの通知が「ブロック（拒否）」に設定されています。ブラウザのアドレスバー左側の鍵アイコン等から通知を「許可」に変更してください。');
  }

  if (!vapidApiOk) {
    recommendations.push('バックエンドサーバーからのVAPID鍵取得API (/api/push/vapid-public-key) が応答しませんでした。サーバーが稼働しているか確認してください。');
  }

  if (!swActive) {
    recommendations.push(`Service Worker (/sw.js) の起動に失敗しました（エラー詳細: ${swErrorDetails || '応答なし/タイムアウト'}）。ブラウザのプライベートモード/シークレットモードや、サードパーティCookie/ストレージ制限が有効になっていないかご確認ください。`);
  }

  return {
    isHttps,
    isTopWindow,
    hasServiceWorker,
    hasPushManager,
    hasNotification,
    permission,
    isIOS,
    isStandalone,
    vapidApiOk,
    swActive,
    swErrorDetails,
    recommendations,
  };
}

