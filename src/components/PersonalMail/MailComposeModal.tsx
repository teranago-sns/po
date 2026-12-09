import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  X,
  Paperclip,
  Trash2,
  Save,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Users,
  ShieldCheck,
  FileText,
  Upload,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { User } from '../../types';
import {
  LocalMailDraftRecord,
  LocalSentMailRecord,
  MailComposeSeed,
  PersonalMailMyAccount,
  PersonalMailSendPreferences,
} from '../../types/personalMail';
import {
  buildLocalSubRecordKey,
  deleteLocalDraft,
  saveLocalDraft,
  saveLocalSentMail,
} from '../../utils/personalMailDb';

export const MAX_MAIL_ATTACHMENT_TOTAL_BYTES = 10 * 1024 * 1024; // 10MB
export const MAX_MAIL_ATTACHMENT_COUNT = 10;
const EMAIL_REGEX = /^[^\s<>@,;:"'\\]+@[^\s<>@,;:"'\\]+\.[^\s<>@,;:"'\\]{2,}$/;

interface MailComposeModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  allUsers: User[];
  account: PersonalMailMyAccount;
  seed: MailComposeSeed | null;
  sendPrefs: PersonalMailSendPreferences;
  onSent: (record: LocalSentMailRecord, deletedDraftId?: string) => void;
  onDraftSaved: (draft: LocalMailDraftRecord) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * カンマ / セミコロン / 読点 / 改行区切りのメールアドレス文字列を安全にパース
 * 「氏名 <user@example.com>」形式からもアドレスを抽出し、制御文字を除去する
 */
export function parseRecipientInput(raw: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  const tokens = raw
    .replace(/[\r\n]+/g, ',')
    .split(/[,;、]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const angleMatch = token.match(/<\s*([^<>\s]+)\s*>$/);
    const candidate = (angleMatch ? angleMatch[1] : token).trim();
    if (!EMAIL_REGEX.test(candidate)) {
      invalid.push(token);
      continue;
    }
    const lower = candidate.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      valid.push(candidate);
    }
  }
  return { valid, invalid };
}

function extractDomain(email: string): string {
  const idx = email.lastIndexOf('@');
  return idx >= 0 ? email.slice(idx + 1).toLowerCase() : '';
}

function buildInitialBodyWithSignature(
  seed: MailComposeSeed,
  signature: string
): string {
  const trimmedSig = signature.trim();
  const baseBody = seed.textBody || '';

  // 既存下書きの再開時はそのまま復元
  if (seed.draftId) {
    return baseBody;
  }

  if (!trimmedSig) {
    return baseBody;
  }

  if (seed.mode === 'new') {
    return baseBody ? `${baseBody}\n\n--\n${trimmedSig}` : `\n\n--\n${trimmedSig}`;
  }

  // 返信・転送時は引用ブロックの前に署名を挿入
  return `\n\n--\n${trimmedSig}\n\n${baseBody}`;
}

function getModeTitle(mode?: MailComposeSeed['mode']): string {
  switch (mode) {
    case 'reply':
      return 'メール返信';
    case 'replyAll':
      return '全員に返信';
    case 'forward':
      return 'メール転送';
    default:
      return '新規メール作成';
  }
}

export const MailComposeModal: React.FC<MailComposeModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  allUsers,
  account,
  seed,
  sendPrefs,
  onSent,
  onDraftSaved,
}) => {
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<MailComposeSeed['mode']>('new');
  const [toInput, setToInput] = useState('');
  const [ccInput, setCcInput] = useState('');
  const [bccInput, setBccInput] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [autoBccSelf, setAutoBccSelf] = useState(true);
  const [subject, setSubject] = useState('');
  const [textBody, setTextBody] = useState('');
  const [inReplyTo, setInReplyTo] = useState<string | undefined>(undefined);
  const [references, setReferences] = useState<string | undefined>(undefined);
  const [attachments, setAttachments] = useState<File[]>([]);

  // 社内メンバー宛先ピッカー
  const [pickerTarget, setPickerTarget] = useState<'to' | 'cc' | 'bcc' | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');

  // UI状態
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isConfirmStep, setIsConfirmStep] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selfEmail = (account.displayEmail || account.mailUser || '').trim();
  const selfDomain = extractDomain(selfEmail);
  const userId = String(currentUser.id);
  const accountId = account.accountId;

  // モーダルオープン時に seed から初期化
  useEffect(() => {
    if (!isOpen || !seed) return;
    setDraftId(seed.draftId);
    setMode(seed.mode || 'new');
    setToInput(seed.to || '');
    setCcInput(seed.cc || '');
    setBccInput(seed.bcc || '');
    setShowCcBcc(Boolean(seed.cc || seed.bcc));
    setAutoBccSelf(
      typeof seed.autoBccSelf === 'boolean' ? seed.autoBccSelf : sendPrefs.autoBccSelfDefault
    );
    setSubject(seed.subject || '');
    setTextBody(buildInitialBodyWithSignature(seed, sendPrefs.signature));
    setInReplyTo(seed.inReplyTo);
    setReferences(seed.references);
    setAttachments([]);
    setPickerTarget(null);
    setPickerSearch('');
    setFormError(null);
    setIsConfirmStep(false);
    setIsSending(false);
  }, [isOpen, seed, sendPrefs.autoBccSelfDefault, sendPrefs.signature]);

  const totalAttachmentBytes = useMemo(
    () => attachments.reduce((sum, f) => sum + (f.size || 0), 0),
    [attachments]
  );

  const remainingAttachmentBytes = Math.max(
    0,
    MAX_MAIL_ATTACHMENT_TOTAL_BYTES - totalAttachmentBytes
  );

  const memberSuggestions = useMemo(() => {
    if (!pickerTarget) return [];
    const q = pickerSearch.trim().toLowerCase();
    return allUsers
      .filter((u) => {
        if ((u as any).isRetired || (u as any).retired) return false;
        const email = (u.email || '').trim();
        if (!email || !EMAIL_REGEX.test(email)) return false;
        if (!q) return true;
        return (
          (u.name || '').toLowerCase().includes(q) ||
          email.toLowerCase().includes(q) ||
          (u.office || '').toLowerCase().includes(q) ||
          (u.division || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [allUsers, pickerTarget, pickerSearch]);

  const parsedRecipients = useMemo(() => {
    const to = parseRecipientInput(toInput);
    const cc = parseRecipientInput(ccInput);
    const bcc = parseRecipientInput(bccInput);
    return { to, cc, bcc };
  }, [toInput, ccInput, bccInput]);

  const externalRecipients = useMemo(() => {
    if (!selfDomain) return [];
    const all = [
      ...parsedRecipients.to.valid,
      ...parsedRecipients.cc.valid,
      ...parsedRecipients.bcc.valid,
    ];
    return all.filter((addr) => {
      const d = extractDomain(addr);
      return d && d !== selfDomain;
    });
  }, [parsedRecipients, selfDomain]);

  if (!isOpen || !seed) return null;

  const appendRecipientToField = (target: 'to' | 'cc' | 'bcc', email: string) => {
    const setter = target === 'to' ? setToInput : target === 'cc' ? setCcInput : setBccInput;
    setter((prev) => {
      const existing = parseRecipientInput(prev).valid;
      if (existing.some((e) => e.toLowerCase() === email.toLowerCase())) {
        return prev;
      }
      const trimmed = prev.trim();
      if (!trimmed) return email;
      return `${trimmed.replace(/[,;\s]+$/, '')}, ${email}`;
    });
    if (target === 'cc' || target === 'bcc') {
      setShowCcBcc(true);
    }
  };

  const handleAddFiles = (fileList: FileList | File[]) => {
    setFormError(null);
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const next = [...attachments];
    let runningBytes = totalAttachmentBytes;
    const errors: string[] = [];

    for (const file of incoming) {
      if (next.length >= MAX_MAIL_ATTACHMENT_COUNT) {
        errors.push(`添付ファイルは最大${MAX_MAIL_ATTACHMENT_COUNT}件までです。`);
        break;
      }
      if (runningBytes + file.size > MAX_MAIL_ATTACHMENT_TOTAL_BYTES) {
        errors.push(
          `「${file.name}」を追加すると添付合計上限（10MB）を超過するため追加できません。`
        );
        continue;
      }
      const isDuplicate = next.some(
        (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified
      );
      if (!isDuplicate) {
        next.push(file);
        runningBytes += file.size;
      }
    }

    setAttachments(next);
    if (errors.length > 0) {
      setFormError(errors[0]);
    }
  };

  const handleRemoveAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, idx) => idx !== index));
    setFormError(null);
  };

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (account.smtpConfigured === false) {
      setFormError(
        '接続先メールサーバーに SMTP（送信サーバー）が未設定です。管理者メニューの「個人メール連携」から SMTP ホスト・ポートを設定してください。'
      );
      return;
    }

    if (parsedRecipients.to.invalid.length > 0) {
      setFormError(`宛先 (To) の形式が正しくありません: ${parsedRecipients.to.invalid.join(', ')}`);
      return;
    }
    if (parsedRecipients.cc.invalid.length > 0) {
      setFormError(`CC の形式が正しくありません: ${parsedRecipients.cc.invalid.join(', ')}`);
      return;
    }
    if (parsedRecipients.bcc.invalid.length > 0) {
      setFormError(`BCC の形式が正しくありません: ${parsedRecipients.bcc.invalid.join(', ')}`);
      return;
    }
    if (parsedRecipients.to.valid.length === 0) {
      setFormError('宛先 (To) を1件以上入力してください。');
      return;
    }
    const totalRecipientCount =
      parsedRecipients.to.valid.length +
      parsedRecipients.cc.valid.length +
      parsedRecipients.bcc.valid.length;
    if (totalRecipientCount > 50) {
      setFormError('1通あたりの宛先（To/CC/BCC合計）は50件以内にしてください。');
      return;
    }
    if (!subject.trim()) {
      setFormError('件名を入力してください。');
      return;
    }
    if (totalAttachmentBytes > MAX_MAIL_ATTACHMENT_TOTAL_BYTES) {
      setFormError('添付ファイルの合計サイズが上限（10MB）を超えています。');
      return;
    }

    setIsConfirmStep(true);
  };

  const handleExecuteSend = async () => {
    if (isSending) return;
    setIsSending(true);
    setFormError(null);

    try {
      const formData = new FormData();
      formData.append('to', JSON.stringify(parsedRecipients.to.valid));
      formData.append('cc', JSON.stringify(parsedRecipients.cc.valid));
      formData.append('bcc', JSON.stringify(parsedRecipients.bcc.valid));
      formData.append('autoBccSelf', autoBccSelf ? 'true' : 'false');
      formData.append('subject', subject.trim());
      formData.append('text', textBody);
      if (inReplyTo) formData.append('inReplyTo', inReplyTo);
      if (references) formData.append('references', references);

      for (const file of attachments) {
        formData.append('attachments', file, file.name);
      }

      const res = await fetch(`${API_BASE_URL}/personal-mail/me/send`, {
        method: 'POST',
        body: formData,
      });

      if (res.status === 404) {
        setIsConfirmStep(false);
        setFormError(
          'メール送信API（/personal-mail/me/send）がまだサーバーへ反映されていません。入力内容は「下書き保存」で端末に保持できます。'
        );
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        throw new Error(data.error || data.message || `メールの送信に失敗しました (${res.status})`);
      }

      const sentAt: string = data.sentAt || new Date().toISOString();
      const sentId = `sent_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const effectiveBcc = [...parsedRecipients.bcc.valid];
      if (
        autoBccSelf &&
        selfEmail &&
        !effectiveBcc.some((addr) => addr.toLowerCase() === selfEmail.toLowerCase())
      ) {
        effectiveBcc.push(selfEmail);
      }

      const sentRecord: LocalSentMailRecord = {
        key: buildLocalSubRecordKey(userId, accountId, sentId),
        id: sentId,
        userId,
        accountId,
        messageId: typeof data.messageId === 'string' ? data.messageId : undefined,
        from: selfEmail,
        to: parsedRecipients.to.valid,
        cc: parsedRecipients.cc.valid,
        bcc: effectiveBcc,
        autoBccSelf,
        subject: subject.trim(),
        textBody,
        attachments: attachments.map((f) => ({
          filename: f.name,
          contentType: f.type || 'application/octet-stream',
          size: f.size,
        })),
        inReplyTo,
        references,
        sentAt,
        timestamp: Date.parse(sentAt) || Date.now(),
      };

      await saveLocalSentMail(sentRecord);
      if (draftId) {
        await deleteLocalDraft(userId, accountId, draftId);
      }
      onSent(sentRecord, draftId);
      onClose();
    } catch (err: any) {
      setIsConfirmStep(false);
      setFormError(err?.message || 'メール送信中にエラーが発生しました。');
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveDraft = async () => {
    if (isSavingDraft) return;
    setIsSavingDraft(true);
    try {
      const nowIso = new Date().toISOString();
      const id = draftId || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const record: LocalMailDraftRecord = {
        key: buildLocalSubRecordKey(userId, accountId, id),
        id,
        userId,
        accountId,
        mode,
        to: toInput,
        cc: ccInput,
        bcc: bccInput,
        autoBccSelf,
        subject,
        textBody,
        inReplyTo,
        references,
        updatedAt: nowIso,
        timestamp: Date.now(),
      };
      await saveLocalDraft(record);
      setDraftId(id);
      onDraftSaved(record);
      onClose();
    } finally {
      setIsSavingDraft(false);
    }
  };

  const usageRatio = Math.min(100, Math.round((totalAttachmentBytes / MAX_MAIL_ATTACHMENT_TOTAL_BYTES) * 100));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/55 backdrop-blur-xs"
      onClick={() => {
        if (!isSending) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden max-h-[94vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Send className="w-4 h-4 text-indigo-600 shrink-0" />
            <h4 className="font-bold text-slate-900 text-sm truncate">
              {isConfirmStep ? '送信内容の最終確認' : getModeTitle(mode)}
            </h4>
            <span className="hidden sm:inline-block text-[11px] font-mono text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-md truncate max-w-[260px]">
              From: {selfEmail}
            </span>
          </div>
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer disabled:opacity-40"
            title="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 送信前確認ステップ */}
        {isConfirmStep ? (
          <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-indigo-900 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-bold">誤送信防止のため宛先・添付内容をご確認ください</div>
                <p className="text-[11px] text-indigo-800">
                  「この内容で送信する」を押すと会社のSMTPサーバー経由で即時送信されます。
                </p>
              </div>
            </div>

            {externalRecipients.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">社外ドメインの宛先が含まれています（{externalRecipients.length}件）</div>
                  <div className="font-mono text-[11px] break-all text-amber-800">
                    {externalRecipients.join(', ')}
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 bg-white">
              <div className="px-4 py-2.5 grid grid-cols-[72px_1fr] gap-2">
                <span className="font-bold text-slate-400">差出人</span>
                <span className="font-mono text-slate-800 break-all">
                  {currentUser.name} &lt;{selfEmail}&gt;
                </span>
              </div>
              <div className="px-4 py-2.5 grid grid-cols-[72px_1fr] gap-2">
                <span className="font-bold text-slate-400">宛先 (To)</span>
                <span className="font-mono text-slate-900 font-semibold break-all">
                  {parsedRecipients.to.valid.join(', ')}
                </span>
              </div>
              {parsedRecipients.cc.valid.length > 0 && (
                <div className="px-4 py-2.5 grid grid-cols-[72px_1fr] gap-2">
                  <span className="font-bold text-slate-400">CC</span>
                  <span className="font-mono text-slate-700 break-all">
                    {parsedRecipients.cc.valid.join(', ')}
                  </span>
                </div>
              )}
              {(parsedRecipients.bcc.valid.length > 0 || autoBccSelf) && (
                <div className="px-4 py-2.5 grid grid-cols-[72px_1fr] gap-2">
                  <span className="font-bold text-slate-400">BCC</span>
                  <div className="space-y-1">
                    {parsedRecipients.bcc.valid.length > 0 && (
                      <div className="font-mono text-slate-700 break-all">
                        {parsedRecipients.bcc.valid.join(', ')}
                      </div>
                    )}
                    {autoBccSelf && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                        <CheckCircle2 className="w-3 h-3" />
                        自分宛て自動BCC: {selfEmail}
                      </span>
                    )}
                  </div>
                </div>
              )}
              <div className="px-4 py-2.5 grid grid-cols-[72px_1fr] gap-2">
                <span className="font-bold text-slate-400">件名</span>
                <span className="font-bold text-slate-900 break-words">{subject.trim()}</span>
              </div>
              <div className="px-4 py-2.5 grid grid-cols-[72px_1fr] gap-2">
                <span className="font-bold text-slate-400">添付</span>
                {attachments.length === 0 ? (
                  <span className="text-slate-400">なし</span>
                ) : (
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-700">
                      {attachments.length}件（合計 {formatBytes(totalAttachmentBytes)}）
                    </div>
                    <ul className="space-y-0.5 text-[11px] text-slate-600">
                      {attachments.map((f, idx) => (
                        <li key={`${f.name}-${idx}`} className="flex items-center gap-1.5">
                          <Paperclip className="w-3 h-3 text-indigo-500 shrink-0" />
                          <span className="truncate">{f.name}</span>
                          <span className="text-slate-400 shrink-0">({formatBytes(f.size)})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <div className="font-bold text-slate-500">本文プレビュー（プレーンテキスト）</div>
              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-3.5 max-h-52 overflow-y-auto">
                {textBody || '(本文なし)'}
              </pre>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={isSending}
                onClick={() => setIsConfirmStep(false)}
                className="px-4 py-2 rounded-xl font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
              >
                修正に戻る
              </button>
              <button
                type="button"
                disabled={isSending}
                onClick={handleExecuteSend}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 shadow-xs cursor-pointer"
              >
                {isSending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>送信中...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>この内容で送信する</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          /* 作成フォーム */
          <form onSubmit={handleOpenConfirm} className="flex flex-col flex-1 min-h-0">
            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
              {account.smtpConfigured === false && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    このメールサーバーに SMTP（送信サーバー）設定が未登録のため送信できません。管理メニュー「個人メール連携」から SMTP を登録してください。
                  </span>
                </div>
              )}

              {formError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{formError}</span>
                </div>
              )}

              {/* 宛先 (To) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-slate-700">宛先 (To) *</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPickerTarget((prev) => (prev === 'to' ? null : 'to'));
                        setPickerSearch('');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5" />
                      社員から追加
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCcBcc((v) => !v)}
                      className="inline-flex items-center gap-0.5 text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      <span>CC / BCC</span>
                      {showCcBcc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={toInput}
                  onChange={(e) => setToInput(e.target.value)}
                  placeholder="example@company.co.jp（複数の場合はカンマ区切り）"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* CC / BCC */}
              {showCcBcc && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="font-bold text-slate-600">CC</label>
                      <button
                        type="button"
                        onClick={() => {
                          setPickerTarget((prev) => (prev === 'cc' ? null : 'cc'));
                          setPickerSearch('');
                        }}
                        className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                      >
                        + 社員から追加
                      </button>
                    </div>
                    <input
                      type="text"
                      value={ccInput}
                      onChange={(e) => setCcInput(e.target.value)}
                      placeholder="カンマ区切りで複数入力可"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="font-bold text-slate-600">BCC</label>
                      <button
                        type="button"
                        onClick={() => {
                          setPickerTarget((prev) => (prev === 'bcc' ? null : 'bcc'));
                          setPickerSearch('');
                        }}
                        className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                      >
                        + 社員から追加
                      </button>
                    </div>
                    <input
                      type="text"
                      value={bccInput}
                      onChange={(e) => setBccInput(e.target.value)}
                      placeholder="カンマ区切りで複数入力可"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              )}

              {/* 社内メンバー宛先ピッカー */}
              {pickerTarget && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-indigo-900 text-[11px]">
                      社員メールアドレスを {pickerTarget.toUpperCase()} に追加
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickerTarget(null)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="氏名・メールアドレス・拠点で検索..."
                    className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1">
                    {memberSuggestions.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => appendRecipientToField(pickerTarget, u.email)}
                        className="text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-indigo-100 border border-slate-200/80 transition-colors cursor-pointer"
                      >
                        <div className="font-bold text-slate-800 truncate">{u.name}</div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">{u.email}</div>
                      </button>
                    ))}
                    {memberSuggestions.length === 0 && (
                      <div className="col-span-2 py-2 text-center text-[11px] text-slate-400">
                        該当する社員メールアドレスがありません
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 自分宛て自動BCCオプション */}
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-emerald-900">
                  <input
                    type="checkbox"
                    checked={autoBccSelf}
                    onChange={(e) => setAutoBccSelf(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>自分宛てに自動で BCC 控えを送る</span>
                </label>
                <span className="text-[11px] text-emerald-800/90 font-mono truncate">
                  {autoBccSelf ? `BCC: ${selfEmail}` : 'OFF（この端末の送信済みのみ保存）'}
                </span>
              </div>

              {/* 件名 */}
              <div className="space-y-1">
                <label className="block font-bold text-slate-700">件名 *</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="件名を入力"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* 本文（プレーンテキスト） */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700">本文（プレーンテキスト）</label>
                  {sendPrefs.signature.trim() && (
                    <button
                      type="button"
                      onClick={() =>
                        setTextBody((prev) => `${prev.replace(/\s+$/, '')}\n\n--\n${sendPrefs.signature.trim()}`)
                      }
                      className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                    >
                      + 署名を末尾に挿入
                    </button>
                  )}
                </div>
                <textarea
                  rows={10}
                  value={textBody}
                  onChange={(e) => setTextBody(e.target.value)}
                  placeholder="本文を入力してください..."
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-sans leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y min-h-[180px]"
                />
              </div>

              {/* 添付ファイルエリア（合計10MB上限） */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingOver(true);
                }}
                onDragLeave={() => setIsDraggingOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingOver(false);
                  if (e.dataTransfer.files?.length) {
                    handleAddFiles(e.dataTransfer.files);
                  }
                }}
                className={`rounded-xl border border-dashed p-3 space-y-2.5 transition-colors ${
                  isDraggingOver
                    ? 'border-indigo-500 bg-indigo-50/70'
                    : 'border-slate-300 bg-slate-50/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Paperclip className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span className="font-bold text-slate-700">
                      添付ファイル（合計 10MB / 最大 {MAX_MAIL_ATTACHMENT_COUNT}件）
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      使用中 {formatBytes(totalAttachmentBytes)} / 10.00 MB（残り {formatBytes(remainingAttachmentBytes)}）
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-indigo-50 hover:border-indigo-200 text-indigo-700 font-bold text-[11px] cursor-pointer transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      ファイル選択
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          handleAddFiles(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>

                {/* 容量バー */}
                <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      usageRatio >= 90 ? 'bg-amber-500' : 'bg-indigo-500'
                    }`}
                    style={{ width: `${usageRatio}%` }}
                  />
                </div>

                {attachments.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {attachments.map((file, idx) => (
                      <div
                        key={`${file.name}-${file.size}-${idx}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span className="truncate font-medium text-slate-800" title={file.name}>
                            {file.name}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            ({formatBytes(file.size)})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer shrink-0"
                          title="添付を削除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    ここへファイルをドラッグ＆ドロップするか「ファイル選択」から添付できます（サーバーには一切保存せずSMTP送信のみ行います）。
                  </p>
                )}
              </div>

              {attachments.length > 0 && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>下書き保存時はテキスト内容のみ保存されます（添付ファイルは送信時に再選択してください）。</span>
                </div>
              )}
            </div>

            {/* フッターボタン */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={isSavingDraft}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                {isSavingDraft ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                下書き保存
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-200/70 hover:bg-slate-200 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  送信内容を確認
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
