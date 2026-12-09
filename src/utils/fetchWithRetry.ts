/**
 * fetchWithRetry.ts
 * 
 * 社内NAS（Synology Nginx リバースプロキシ）やモバイル・Wi-Fi環境における
 * 一時的なソケット切断や keep-alive 再利用競合（Failed to fetch）を
 * 透過的に自動リトライしてデータ同期エラー表示のチラつき・誤報を防止するユーティリティ
 */

import { apiFetch } from '../config/api';

const DEFAULT_GET_TIMEOUT_MS = 20000;

export async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  retries = 2,
  baseDelay = 500,
  timeoutMs?: number
): Promise<Response> {
  const method = (
    init?.method ||
    (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
  ).toUpperCase();
  const isReadOnlyMethod = method === 'GET' || method === 'HEAD';
  const effectiveTimeoutMs =
    timeoutMs !== undefined
      ? timeoutMs
      : isReadOnlyMethod
      ? DEFAULT_GET_TIMEOUT_MS
      : 0;

  let attempt = 0;
  while (true) {
    let controller: AbortController | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let didTimeout = false;
    let onExternalAbort: (() => void) | null = null;
    const externalSignal = init?.signal;

    try {
      let requestInit = init;

      if (effectiveTimeoutMs > 0 && typeof AbortController !== 'undefined') {
        controller = new AbortController();
        if (externalSignal) {
          if (externalSignal.aborted) {
            controller.abort();
          } else {
            onExternalAbort = () => controller?.abort();
            externalSignal.addEventListener('abort', onExternalAbort, { once: true });
          }
        }
        timeoutId = setTimeout(() => {
          didTimeout = true;
          controller?.abort();
        }, effectiveTimeoutMs);
        requestInit = {
          ...init,
          signal: controller.signal,
        };
      }

      const response = await apiFetch(input, requestInit);
      // 502/503/504 等の一時的なリバースプロキシエラー時もリトライ対象
      if ((response.status === 502 || response.status === 503 || response.status === 504) && attempt < retries) {
        attempt++;
        await new Promise(res => setTimeout(res, baseDelay * attempt));
        continue;
      }
      return response;
    } catch (err: any) {
      // 呼び出し元から明示的に中断された場合はリトライしない
      if (externalSignal?.aborted && !didTimeout) {
        throw err;
      }

      const normalizedError = didTimeout
        ? new Error(`応答タイムアウト (${Math.round(effectiveTimeoutMs / 1000)}秒)`)
        : err;

      attempt++;
      // Failed to fetch / NetworkError / タイムアウトの場合にリトライ
      if (attempt <= retries) {
        await new Promise(res => setTimeout(res, baseDelay * attempt));
        continue;
      }
      throw normalizedError;
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (externalSignal && onExternalAbort) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}

