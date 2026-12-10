/**
 * 外部HTMLメール用サニタイザー＆安全なiframe srcDocビルダー
 *
 * セキュリティ方針:
 * 1. 危険な要素（script, iframe, object, embed, form, meta, link, base, svg 等）を完全除去
 * 2. on* イベントハンドラ・srcdoc・javascript:/vbscript:/data: リンクを完全除去
 * 3. 既定では外部画像（http:// / https://）をブロックしてトラッキングピクセルを遮断し、
 *    ユーザーが明示的に「外部画像を表示」を選んだ場合のみ読み込む
 * 4. 出力は sandbox="allow-popups allow-popups-to-escape-sandbox"（スクリプト実行・親オリジンアクセス不可）の
 *    iframe srcDoc に封じ込めて描画する
 */

export interface SanitizedMailHtmlResult {
  srcDoc: string;
  blockedExternalImageCount: number;
}

const BLOCKED_TAGS = new Set([
  'script',
  'noscript',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'meta',
  'link',
  'base',
  'svg',
  'math',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'template',
  'portal',
]);

const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

function isSafeLinkUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed, 'https://example.invalid');
    return SAFE_LINK_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

function isExternalHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeInlineImageDataUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim().toLowerCase();
  // SVG はスクリプト埋め込みリスクがあるため除外
  return /^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,/i.test(trimmed);
}

function sanitizeInlineStyle(styleValue: string, allowExternalImages: boolean): { value: string; blockedCount: number } {
  let blockedCount = 0;
  // expression(), behavior:, -moz-binding, @import, javascript: を除去
  let cleaned = styleValue
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/behavior\s*:[^;]*/gi, '')
    .replace(/-moz-binding\s*:[^;]*/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '');

  // background / background-image の外部 url(...) を制御
  cleaned = cleaned.replace(/url\s*\(([^)]*)\)/gi, (_match, inner) => {
    const unquoted = String(inner || '').trim().replace(/^['"]|['"]$/g, '');
    if (isSafeInlineImageDataUrl(unquoted)) {
      return `url("${unquoted}")`;
    }
    if (isExternalHttpUrl(unquoted)) {
      if (allowExternalImages) {
        return `url("${unquoted.replace(/"/g, '%22')}")`;
      }
      blockedCount += 1;
      return 'none';
    }
    return 'none';
  });

  return { value: cleaned, blockedCount };
}

function sanitizeStyleTagCss(cssText: string, allowExternalImages: boolean): { css: string; blockedCount: number } {
  let blockedCount = 0;
  let cleaned = cssText
    .replace(/<\/?style/gi, '')
    .replace(/[<>]/g, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/behavior\s*:[^;{}]*/gi, '')
    .replace(/-moz-binding\s*:[^;{}]*/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '');

  cleaned = cleaned.replace(/url\s*\(([^)]*)\)/gi, (_match, inner) => {
    const unquoted = String(inner || '').trim().replace(/^['"]|['"]$/g, '');
    if (isSafeInlineImageDataUrl(unquoted)) {
      return `url("${unquoted}")`;
    }
    if (isExternalHttpUrl(unquoted)) {
      if (allowExternalImages) {
        return `url("${unquoted.replace(/"/g, '%22')}")`;
      }
      blockedCount += 1;
      return 'none';
    }
    return 'none';
  });

  return { css: cleaned, blockedCount };
}

export function buildSafeMailSrcDoc(
  rawHtml: string,
  options: { allowExternalImages?: boolean } = {}
): SanitizedMailHtmlResult {
  const allowExternalImages = Boolean(options.allowExternalImages);
  let blockedExternalImageCount = 0;

  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return {
      srcDoc: '<!doctype html><html><body></body></html>',
      blockedExternalImageCount: 0,
    };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml || '', 'text/html');

  // スタイルタグを安全に抽出・サニタイズ
  const collectedStyles: string[] = [];
  const styleNodes = Array.from(doc.querySelectorAll('style'));
  for (const styleEl of styleNodes) {
    const { css, blockedCount } = sanitizeStyleTagCss(styleEl.textContent || '', allowExternalImages);
    blockedExternalImageCount += blockedCount;
    if (css.trim()) {
      collectedStyles.push(css);
    }
    styleEl.remove();
  }

  const walkAndSanitize = (root: Element) => {
    const children = Array.from(root.children);
    for (const el of children) {
      const tag = el.tagName.toLowerCase();
      if (BLOCKED_TAGS.has(tag)) {
        el.remove();
        continue;
      }

      // 属性サニタイズ
      const attrs = Array.from(el.attributes);
      for (const attr of attrs) {
        const name = attr.name.toLowerCase();
        const val = attr.value || '';

        // すべての on* イベントハンドラと危険属性を除去
        if (
          name.startsWith('on') ||
          name === 'srcdoc' ||
          name === 'formaction' ||
          name === 'xlink:href' ||
          name === 'action' ||
          name === 'poster' ||
          name === 'ping'
        ) {
          el.removeAttribute(attr.name);
          continue;
        }

        if (name === 'style') {
          const { value, blockedCount } = sanitizeInlineStyle(val, allowExternalImages);
          blockedExternalImageCount += blockedCount;
          if (value.trim()) {
            el.setAttribute('style', value);
          } else {
            el.removeAttribute('style');
          }
          continue;
        }

        if (name === 'href') {
          if (!isSafeLinkUrl(val)) {
            el.removeAttribute('href');
          }
          continue;
        }

        if (name === 'src' || name === 'srcset' || name === 'background') {
          if (name === 'srcset') {
            if (!allowExternalImages) {
              el.removeAttribute('srcset');
            }
            continue;
          }

          if (isSafeInlineImageDataUrl(val)) {
            // インラインBase64画像（PNG/JPG/GIF/WEBP）は安全に表示
            continue;
          }

          if (isExternalHttpUrl(val)) {
            if (allowExternalImages) {
              continue;
            }
            blockedExternalImageCount += 1;
            el.removeAttribute(attr.name);
            if (tag === 'img') {
              const altText = el.getAttribute('alt') || '外部画像（非表示）';
              el.setAttribute('alt', altText);
              el.setAttribute(
                'style',
                'display:inline-block;padding:4px 8px;border:1px dashed #cbd5e1;border-radius:6px;background:#f8fafc;color:#64748b;font-size:11px;max-width:100%;'
              );
            }
            continue;
          }

          // cid: や javascript: 等は除去
          el.removeAttribute(attr.name);
        }
      }

      if (tag === 'a' && el.hasAttribute('href')) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }

      walkAndSanitize(el);
    }
  };

  if (doc.body) {
    walkAndSanitize(doc.body);
  }

  const safeBodyHtml = doc.body ? doc.body.innerHTML : '';
  const cspImgSrc = allowExternalImages ? "img-src https: http: data:;" : "img-src data:;";
  const cspContent = `default-src 'none'; ${cspImgSrc} style-src 'unsafe-inline'; font-src data:;`;

  const srcDoc = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${cspContent}" />
<meta name="referrer" content="no-referrer" />
<base target="_blank" />
<style>
  html, body {
    margin: 0;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, sans-serif;
    font-size: 14px;
    line-height: 1.65;
    color: #1e293b;
    background: #ffffff;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  img { max-width: 100%; height: auto; }
  table { max-width: 100% !important; border-collapse: collapse; }
  pre, code { white-space: pre-wrap; word-break: break-word; }
  a { color: #4f46e5; text-decoration: underline; }
  blockquote {
    margin: 8px 0;
    padding: 4px 12px;
    border-left: 3px solid #cbd5e1;
    color: #475569;
  }
</style>
${collectedStyles.length > 0 ? `<style>${collectedStyles.join('\n')}</style>` : ''}
</head>
<body>${safeBodyHtml}</body>
</html>`;

  return {
    srcDoc,
    blockedExternalImageCount,
  };
}

const BLOCK_BREAK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'blockquote',
  'pre',
  'li',
  'tr',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

/**
 * HTMLメール本文から安全にプレーンテキストを抽出する
 * （HTMLのみのメールでタスク化・予定登録・返信引用・一覧プレビューが空になるのを防止）
 * ※ 会議URLなどの <a href="https://...">リンク</a> もテキストへ残す
 */
export function extractPlainTextFromHtml(rawHtml?: string): string {
  if (!rawHtml || !rawHtml.trim()) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return rawHtml
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const root = doc.body || doc.documentElement;
    if (!root) return '';

    const chunks: string[] = [];

    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent || '').replace(/\u00a0/g, ' ');
        if (text) chunks.push(text);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === 'style' || tag === 'head' || BLOCKED_TAGS.has(tag)) {
        return;
      }
      if (tag === 'br') {
        chunks.push('\n');
        return;
      }

      const isBlock = BLOCK_BREAK_TAGS.has(tag);
      if (isBlock && chunks.length > 0 && !chunks[chunks.length - 1].endsWith('\n')) {
        chunks.push('\n');
      }
      if (tag === 'li') {
        chunks.push('・');
      }

      if (tag === 'a') {
        const href = (el.getAttribute('href') || '').trim();
        const label = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (label) {
          chunks.push(label);
        }
        if (isExternalHttpUrl(href) && (!label || !label.includes(href))) {
          chunks.push(label ? ` (${href})` : href);
        }
        return;
      }

      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }

      if (tag === 'td' || tag === 'th') {
        chunks.push(' ');
      } else if (isBlock) {
        chunks.push('\n');
      }
    };

    walk(root);

    return chunks
      .join('')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return '';
  }
}

