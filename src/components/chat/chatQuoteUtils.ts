/**
 * チャット引用返信（Quote Reply）ユーティリティ
 */

export interface ParsedQuote {
  id?: string;
  senderName?: string;
  quoteText: string;
}

export interface ParsedMessageWithQuote {
  quote: ParsedQuote | null;
  actualContent: string;
}

const QUOTE_TAG_REGEX = /^\[quote(?:\s+id="([^"]*)")?(?:\s+name="([^"]*)")?\]([\s\S]*?)\[\/quote\](?:\n|\r\n)?([\s\S]*)$/;

/**
 * 本文から [quote ...]...[/quote] を検知・分離パースする
 */
export function parseMessageQuote(content: string | undefined | null): ParsedMessageWithQuote {
  if (!content) {
    return { quote: null, actualContent: '' };
  }

  const match = content.match(QUOTE_TAG_REGEX);
  if (match) {
    return {
      quote: {
        id: match[1] || undefined,
        senderName: match[2] || undefined,
        quoteText: (match[3] || '').trim(),
      },
      actualContent: match[4] || '',
    };
  }

  // Markdown引用 (> 本文) の簡易サポート
  if (content.startsWith('> ')) {
    const lines = content.split('\n');
    const quoteLines: string[] = [];
    let restIndex = 0;

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2));
      } else {
        restIndex = i;
        break;
      }
    }

    if (quoteLines.length > 0 && restIndex > 0) {
      return {
        quote: {
          quoteText: quoteLines.join('\n').trim(),
        },
        actualContent: lines.slice(restIndex).join('\n').trim(),
      };
    }
  }

  return { quote: null, actualContent: content };
}

const ANY_QUOTE_BLOCK_REGEX = /\[quote[^\]]*\][\s\S]*?\[\/quote\]\s*/g;
const ORPHAN_QUOTE_TAG_REGEX = /\[\/?quote[^\]]*\]/g;

export interface StrippedQuoteResult {
  hasQuote: boolean;
  quoteSenderName?: string;
  quoteText: string;
  bodyText: string;
}

export interface ChatPreviewMessageLike {
  content?: string | null;
  type?: string;
  stampText?: string;
  stampId?: string;
  quizId?: string;
  quiz?: { question?: string } | null;
  attachments?: Array<{ name?: string }> | null;
  images?: unknown[] | null;
  imageUrl?: string | null;
}

export interface FormatChatPreviewOptions {
  /** 引用返信時に先頭へ「↩ 」を付与する（デフォルト: true） */
  includeQuoteIndicator?: boolean;
  /** 最大文字数（超過時は末尾に「…」を付与） */
  maxLength?: number;
  /** 本文が空のときのフォールバック文言 */
  emptyFallback?: string;
}

function normalizeSingleLine(text: string): string {
  return text.replace(/\r?\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * メッセージ本文から [quote ...]...[/quote] や Markdown引用 (> ...) を安全に分離・除去する
 */
export function stripQuoteMarkup(content: string | undefined | null): StrippedQuoteResult {
  if (!content) {
    return { hasQuote: false, quoteText: '', bodyText: '' };
  }

  const parsed = parseMessageQuote(content);
  if (parsed.quote) {
    const cleanedBody = (parsed.actualContent || '')
      .replace(ANY_QUOTE_BLOCK_REGEX, '')
      .replace(ORPHAN_QUOTE_TAG_REGEX, '')
      .trim();
    return {
      hasQuote: true,
      quoteSenderName: parsed.quote.senderName,
      quoteText: parsed.quote.quoteText || '',
      bodyText: cleanedBody,
    };
  }

  // 先頭以外に含まれる引用ブロックや閉じ忘れタグへのフォールバック除去
  if (content.includes('[quote') || content.includes('[/quote]')) {
    const cleanedBody = content
      .replace(ANY_QUOTE_BLOCK_REGEX, '')
      .replace(ORPHAN_QUOTE_TAG_REGEX, '')
      .trim();
    return {
      hasQuote: true,
      quoteText: '',
      bodyText: cleanedBody,
    };
  }

  // 全行が "> " 引用のみのケース
  if (content.startsWith('> ')) {
    const lines = content.split(/\r?\n/);
    if (lines.every((line) => line.startsWith('> ') || line.trim() === '')) {
      const quoteText = lines
        .map((line) => (line.startsWith('> ') ? line.slice(2) : line))
        .join('\n')
        .trim();
      return {
        hasQuote: true,
        quoteText,
        bodyText: '',
      };
    }
  }

  return {
    hasQuote: false,
    quoteText: '',
    bodyText: content.trim(),
  };
}

/**
 * ルーム一覧・通知センター・Web Push・全体検索・マイページ共通の
 * 1行プレビュー文言を生成する（案A: 引用返信時は「↩ 」＋返信本文）
 */
export function formatChatMessagePreview(
  input: ChatPreviewMessageLike | string | undefined | null,
  options?: FormatChatPreviewOptions
): string {
  if (!input) return '';

  const includeQuoteIndicator = options?.includeQuoteIndicator ?? true;
  const emptyFallback = options?.emptyFallback ?? 'メッセージを送信しました';
  const maxLength = options?.maxLength;

  const msg: ChatPreviewMessageLike =
    typeof input === 'string' ? { content: input, type: 'text' } : input;

  const { hasQuote, quoteSenderName, quoteText, bodyText } = stripQuoteMarkup(msg.content);
  const replyPrefix = hasQuote && includeQuoteIndicator ? '↩ ' : '';
  const cleanBody = normalizeSingleLine(bodyText);

  let preview = '';

  if (msg.type === 'quiz' || msg.quizId) {
    const qText = normalizeSingleLine(msg.quiz?.question || cleanBody || 'クイズが送信されました');
    preview = `${replyPrefix}📊 [クイズ] ${qText}`;
  } else if (msg.type === 'stamp' || msg.stampId) {
    const stampLabel = normalizeSingleLine(msg.stampText || cleanBody);
    preview = stampLabel ? `${replyPrefix}😊 [スタンプ] ${stampLabel}` : `${replyPrefix}😊 [スタンプ]`;
  } else if (
    msg.type === 'image' ||
    Boolean(msg.imageUrl) ||
    (Array.isArray(msg.images) && msg.images.length > 0)
  ) {
    const caption = cleanBody && cleanBody !== '写真を送信しました' ? cleanBody : '';
    preview = caption ? `${replyPrefix}📷 [写真] ${caption}` : `${replyPrefix}📷 写真を送信しました`;
  } else if (cleanBody) {
    preview = `${replyPrefix}${cleanBody}`;
  } else if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
    const fileName = normalizeSingleLine(msg.attachments[0]?.name || 'ファイルを送信しました');
    preview = `${replyPrefix}📎 ${fileName}`;
  } else if (hasQuote) {
    if (quoteSenderName) {
      preview = `${replyPrefix}${quoteSenderName}へ返信しました`;
    } else if (quoteText) {
      preview = `${replyPrefix}${normalizeSingleLine(quoteText)}`;
    } else {
      preview = `${replyPrefix}返信しました`;
    }
  } else {
    preview = emptyFallback;
  }

  if (maxLength && preview.length > maxLength) {
    return `${preview.slice(0, maxLength)}…`;
  }

  return preview;
}

/**
 * 全体検索用：[quote id="..." name="..."] のタグ文字列を除外した純粋な検索対象テキストを返す
 */
export function getSearchableChatMessageText(
  input: ChatPreviewMessageLike | string | undefined | null
): string {
  if (!input) return '';

  const msg: ChatPreviewMessageLike =
    typeof input === 'string' ? { content: input } : input;

  const { quoteText, bodyText } = stripQuoteMarkup(msg.content);
  const parts: string[] = [];

  if (bodyText) parts.push(bodyText);
  if (quoteText) parts.push(quoteText);
  if (msg.stampText) parts.push(msg.stampText);
  if (msg.quiz?.question) parts.push(msg.quiz.question);
  if (Array.isArray(msg.attachments)) {
    msg.attachments.forEach((a) => {
      if (a?.name) parts.push(a.name);
    });
  }

  return normalizeSingleLine(parts.join(' '));
}

/**
 * 元メッセージから引用用スニペット文字列を抽出・整形する
 */
export function extractQuoteSnippet(
  input: string | { content?: string; type?: string } | undefined | null,
  fallbackType?: string
): string {
  const content = typeof input === 'string' ? input : input?.content;
  const type = typeof input === 'string' ? fallbackType : (input?.type || fallbackType);

  if (type === 'quiz') return '【クイズ・アンケート出題】';
  if (type === 'stamp') return '【スタンプ】';
  if (type === 'image') return '【写真】';
  if (type === 'file') return '【添付ファイル】';
  if (!content) return '';

  // 既に引用が含まれる場合は二重引用を防止
  const clean = stripQuoteMarkup(content).bodyText;
  if (clean.length > 120) {
    return clean.slice(0, 120) + '…';
  }
  return clean;
}

/**
 * 引用先メッセージへのスムーススクロール＆ハイライト
 */
export function jumpToQuotedMessage(messageId?: string) {
  if (!messageId) return;
  const target = document.getElementById(`chat-msg-${messageId}`);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('bg-indigo-50/80', 'transition-colors', 'duration-500');
    setTimeout(() => {
      target.classList.remove('bg-indigo-50/80');
    }, 1500);
  }
}
