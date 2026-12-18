import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Mail,
  RefreshCw,
  Search,
  Star,
  Paperclip,
  Trash2,
  Eye,
  EyeOff,
  CheckSquare,
  CalendarPlus,
  Reply,
  ReplyAll,
  Forward,
  AlertTriangle,
  ShieldCheck,
  Loader2,
  ArrowLeft,
  Download,
  FileText,
  Image as ImageIcon,
  Inbox,
  MailOpen,
  X,
  CheckCircle2,
  Info,
  Archive,
  ArchiveRestore,
  ChevronDown,
  Send,
  PenSquare,
  FileEdit,
  Settings,
  Filter,
  Clock,
  Bell,
  MoreVertical,
  Globe,
  SlidersHorizontal,
  RotateCcw,
} from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { AttachmentFile, CalendarEvent, EventType, User } from '../../types';
import {
  ExcludedMailAutoCleanupDays,
  ExcludedMailCleanupMode,
  LocalMailDraftRecord,
  LocalPersonalMailRecord,
  LocalSentMailRecord,
  MailAttachmentMeta,
  MailComposeSeed,
  PersonalMailAutoCheckInterval,
  PersonalMailAutoCheckPreferences,
  PersonalMailBodyPayload,
  PersonalMailExcludedCleanupPreferences,
  PersonalMailExcludeRule,
  PersonalMailExcludeRuleDraft,
  PersonalMailFlagItem,
  PersonalMailHeaderPayload,
  PersonalMailImportantRule,
  PersonalMailImportantRuleDraft,
  PersonalMailMyAccount,
  PersonalMailSendPreferences,
} from '../../types/personalMail';
import {
  applyServerMailFlags,
  bulkExcludeLocalMails,
  bulkRestoreLocalMails,
  bulkStarLocalMails,
  cleanupExcludedLocalMails,
  clearLocalMailCacheForUser,
  deleteLocalDraft,
  deleteLocalSentMail,
  filterExcludedMailsForCleanup,
  getDisplayableAttachments,
  getMailPlainText,
  loadExcludedCleanupPreferences,
  loadLocalDrafts,
  loadLocalMailMeta,
  loadLocalMails,
  loadLocalSentMails,
  loadMailAutoCheckPreferences,
  loadMailSendPreferences,
  loadPurgedExcludedUidls,
  mergeSyncedHeaders,
  normalizeMailAddressList,
  patchLocalMailRecord,
  prunePurgedExcludedUidls,
  saveExcludedCleanupPreferences,
  saveFetchedMailBody,
  saveMailAutoCheckPreferences,
  saveMailSendPreferences,
} from '../../utils/personalMailDb';
import {
  BackgroundMailCheckResult,
  enterPersonalMailBusySection,
  recordPersonalMailSyncedNow,
  releasePersonalMailSyncLock,
} from '../../utils/personalMailAutoCheck';
import {
  buildRuleDraftFromMail,
  createMyMailExcludeRule,
  deleteMyMailExcludeRule,
  fetchMyMailExcludeRules,
  findMatchingExcludeRule,
  getEffectiveExcludeRules,
  setMyOrgRuleOverride,
  updateMyMailExcludeRule,
} from '../../utils/personalMailExcludeRules';
import {
  buildImportantRuleDraftFromMail,
  createImportantRuleRecord,
  findMatchingImportantRule,
  getEffectiveImportantRules,
  resolvePersonalImportantRules,
  saveLocalImportantRules,
  updateImportantRuleRecord,
} from '../../utils/personalMailImportantRules';
import { buildSafeMailSrcDoc } from '../../utils/mailHtmlSanitizer';
import { FilePreviewModal } from '../FilePreviewModal';
import { QuickTaskFromSourceModal } from '../ProjectManagement/QuickTaskFromSourceModal';
import { ensureJstIsoString, getLocalDateStr } from '../../utils/dateUtils';
import { MailComposeModal } from './MailComposeModal';
import { MailExcludeRulesModal } from './MailExcludeRulesModal';
import { MailImportantRulesModal } from './MailImportantRulesModal';

interface PersonalMailViewProps {
  currentUser: User;
  allUsers: User[];
  account: PersonalMailMyAccount | null;
  impersonatorAdmin?: User | null;
  onAddEvent?: (eventData: Omit<CalendarEvent, 'id'>) => void | Promise<void>;
  onUnreadCountChange?: (count: number) => void;
  onUpdateUser?: (updatedUser: User) => void | Promise<void>;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMailListDateJst(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const fmtDate = (dt: Date) =>
    dt.toLocaleDateString('ja-JP', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  if (fmtDate(d) === fmtDate(now)) {
    return d.toLocaleTimeString('ja-JP', {
      timeZone: 'Asia/Tokyo',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const y1 = d.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric' });
  const y2 = now.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric' });
  if (y1 === y2) {
    return d.toLocaleDateString('ja-JP', {
      timeZone: 'Asia/Tokyo',
      month: 'numeric',
      day: 'numeric',
    });
  }
  return d.toLocaleDateString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
}

function formatMailFullDateJst(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function extractSenderDisplay(mail: LocalPersonalMailRecord): string {
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  if (fromList.length > 0) {
    const primary = fromList[0];
    return primary.name?.trim() || primary.address || mail.fromText || '(差出人不明)';
  }
  return mail.fromText || '(差出人不明)';
}

function buildSafeMailtoHref(mail: LocalPersonalMailRecord): string | null {
  const replyList = normalizeMailAddressList(mail.replyTo);
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  const replyAddr =
    replyList[0]?.address ||
    fromList[0]?.address ||
    (mail.fromText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0] ?? '');
  if (!replyAddr || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyAddr)) {
    return null;
  }
  const cleanSubject = mail.subject.startsWith('Re:') ? mail.subject : `Re: ${mail.subject}`;
  return `mailto:${encodeURIComponent(replyAddr)}?subject=${encodeURIComponent(cleanSubject)}`;
}

function sanitizeDownloadFilename(name?: string): string {
  const cleaned = (name || 'attachment')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim();
  return cleaned || 'attachment';
}

function normalizeMessageId(id?: string): string {
  if (!id) return '';
  return id.trim().replace(/^<|>$/g, '').toLowerCase();
}

function quoteOriginalMailText(mail: LocalPersonalMailRecord): string {
  const headerLine = `${formatMailFullDateJst(mail.date)} ${mail.fromText}:`;
  const rawBody = getMailPlainText(mail);
  if (!rawBody) {
    return `${headerLine}\n> `;
  }
  const quotedLines = rawBody
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
  return `${headerLine}\n${quotedLines}`;
}

function formatForwardMailText(mail: LocalPersonalMailRecord): string {
  const lines = [
    '---------- 転送メッセージ ----------',
    `差出人: ${mail.fromText}`,
    `日時: ${formatMailFullDateJst(mail.date)}`,
    `件名: ${mail.subject || '(件名なし)'}`,
  ];
  if (mail.toText) lines.push(`宛先: ${mail.toText}`);
  if (mail.ccText) lines.push(`CC: ${mail.ccText}`);
  lines.push('', getMailPlainText(mail));
  return lines.join('\n');
}

function extractPrimaryReplyAddress(mail: LocalPersonalMailRecord): string {
  const replyList = normalizeMailAddressList(mail.replyTo);
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  return (
    replyList[0]?.address ||
    fromList[0]?.address ||
    (mail.fromText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0] ?? '')
  );
}

function isSelfSentBccCopy(mail: LocalPersonalMailRecord, selfEmailsLower: Set<string>): boolean {
  if (selfEmailsLower.size === 0) return false;
  const fromList = normalizeMailAddressList(mail.from, mail.fromText);
  const fromIsSelf = fromList.some((a) => selfEmailsLower.has(a.address.toLowerCase()));
  if (!fromIsSelf) return false;
  const toList = normalizeMailAddressList(mail.to, mail.toText);
  // 宛先(To)に自分以外の誰かが含まれていれば、自分が送信して自動BCCで戻ってきた控えと判定
  return toList.some((a) => !selfEmailsLower.has(a.address.toLowerCase()));
}

export const PersonalMailView: React.FC<PersonalMailViewProps> = ({
  currentUser,
  allUsers,
  account,
  impersonatorAdmin,
  onAddEvent,
  onUnreadCountChange,
  onUpdateUser,
}) => {
  const [mails, setMails] = useState<LocalPersonalMailRecord[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [serverTotalCount, setServerTotalCount] = useState<number | null>(null);
  const [unloadedServerCount, setUnloadedServerCount] = useState<number | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
    actionLabel?: string;
    onAction?: () => void | Promise<void>;
  } | null>(null);

  // 一覧行のクイックメニュー（⋮ボタン / PC右クリック共通）
  const [mailActionMenu, setMailActionMenu] = useState<{
    mail: LocalPersonalMailRecord;
    x: number;
    y: number;
  } | null>(null);
  const [quickExcludingUidl, setQuickExcludingUidl] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [folderMode, setFolderMode] = useState<'inbox' | 'sent' | 'drafts'>('inbox');
  const [filterMode, setFilterMode] = useState<'all' | 'starred' | 'attachments' | 'excluded'>('all');
  const [selectedUidl, setSelectedUidl] = useState<string | null>(null);

  // ローカル送信済み・下書き・作成モーダル・送信設定
  const [sentMails, setSentMails] = useState<LocalSentMailRecord[]>([]);
  const [drafts, setDrafts] = useState<LocalMailDraftRecord[]>([]);
  const [selectedSentId, setSelectedSentId] = useState<string | null>(null);
  const [composeSeed, setComposeSeed] = useState<MailComposeSeed | null>(null);
  const [isComposeOpen, setIsComposeOpen] = useState(false);
  const [sendPrefs, setSendPrefs] = useState<PersonalMailSendPreferences>(() =>
    loadMailSendPreferences(String(currentUser.id))
  );
  const [autoCheckPrefs, setAutoCheckPrefs] = useState<PersonalMailAutoCheckPreferences>(() =>
    loadMailAutoCheckPreferences(String(currentUser.id))
  );
  const [excludedCleanupPrefs, setExcludedCleanupPrefs] =
    useState<PersonalMailExcludedCleanupPreferences>(() =>
      loadExcludedCleanupPreferences(String(currentUser.id))
    );
  const [isPrefsModalOpen, setIsPrefsModalOpen] = useState(false);
  const [prefsDraftSignature, setPrefsDraftSignature] = useState('');
  const [prefsDraftAutoBcc, setPrefsDraftAutoBcc] = useState(true);
  const [prefsDraftInterval, setPrefsDraftInterval] = useState<PersonalMailAutoCheckInterval>(0);
  const [prefsDraftToastOnNew, setPrefsDraftToastOnNew] = useState(false);
  const [prefsDraftPushOnImportant, setPrefsDraftPushOnImportant] = useState(false);
  const [prefsDraftAutoCleanupDays, setPrefsDraftAutoCleanupDays] =
    useState<ExcludedMailAutoCleanupDays>(0);
  const [cleanupMode, setCleanupMode] = useState<ExcludedMailCleanupMode>('older_than_30d');
  const [isConfirmingCleanup, setIsConfirmingCleanup] = useState(false);
  const [isRunningCleanup, setIsRunningCleanup] = useState(false);

  // 本文取得状態
  const [fetchingBodyUidl, setFetchingBodyUidl] = useState<string | null>(null);
  const [bodyFetchError, setBodyFetchError] = useState<string | null>(null);
  const [viewFormat, setViewFormat] = useState<'html' | 'text'>('html');
  const [allowExternalImages, setAllowExternalImages] = useState(false);

  // 添付プレビュー・DL
  const [loadingAttachmentIdx, setLoadingAttachmentIdx] = useState<number | null>(null);
  const [previewFile, setPreviewFile] = useState<AttachmentFile | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);

  // 連携モーダル
  const [isQuickTaskOpen, setIsQuickTaskOpen] = useState(false);
  const [isQuickEventOpen, setIsQuickEventOpen] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState(() => getLocalDateStr(new Date()));
  const [eventStartTime, setEventStartTime] = useState('10:00');
  const [eventEndTime, setEventEndTime] = useState('11:00');
  const [eventAllDay, setEventAllDay] = useState(false);
  const [eventType, setEventType] = useState<EventType>('personal');
  const [eventMemo, setEventMemo] = useState('');
  const [isSavingEvent, setIsSavingEvent] = useState(false);

  // ローカルキャッシュ消去確認
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);

  // 自動除外ルール（全社・拠点・個人 / 個人優先）
  const [personalExcludeRules, setPersonalExcludeRules] = useState<PersonalMailExcludeRule[]>([]);
  const [orgExcludeRules, setOrgExcludeRules] = useState<PersonalMailExcludeRule[]>([]);
  const [disabledOrgRuleIds, setDisabledOrgRuleIds] = useState<string[]>([]);
  const [isExcludeRulesLocalFallback, setIsExcludeRulesLocalFallback] = useState(false);
  const [isExcludeRulesModalOpen, setIsExcludeRulesModalOpen] = useState(false);
  const [excludeRuleInitialDraft, setExcludeRuleInitialDraft] =
    useState<PersonalMailExcludeRuleDraft | null>(null);

  const effectiveExcludeRules = useMemo(
    () => getEffectiveExcludeRules(personalExcludeRules, orgExcludeRules, disabledOrgRuleIds),
    [personalExcludeRules, orgExcludeRules, disabledOrgRuleIds]
  );
  const effectiveExcludeRulesRef = useRef<PersonalMailExcludeRule[]>(effectiveExcludeRules);
  useEffect(() => {
    effectiveExcludeRulesRef.current = effectiveExcludeRules;
  }, [effectiveExcludeRules]);

  const userId = String(currentUser.id);
  const accountId = account?.accountId || '';

  // 自動重要メールルール（個人専用 / 除外ルールより優先）
  const [personalImportantRules, setPersonalImportantRules] = useState<PersonalMailImportantRule[]>(
    () =>
      resolvePersonalImportantRules(
        String(currentUser.id),
        currentUser.preferences?.personalMailImportantRules
      )
  );
  const personalImportantRulesRef = useRef<PersonalMailImportantRule[]>(personalImportantRules);
  useEffect(() => {
    personalImportantRulesRef.current = personalImportantRules;
  }, [personalImportantRules]);

  useEffect(() => {
    const resolved = resolvePersonalImportantRules(
      userId,
      currentUser.preferences?.personalMailImportantRules
    );
    setPersonalImportantRules(resolved);
    personalImportantRulesRef.current = resolved;
  }, [userId, currentUser.preferences?.personalMailImportantRules]);

  const effectiveImportantRules = useMemo(
    () => getEffectiveImportantRules(personalImportantRules),
    [personalImportantRules]
  );
  const effectiveImportantRulesRef = useRef<PersonalMailImportantRule[]>(effectiveImportantRules);
  useEffect(() => {
    effectiveImportantRulesRef.current = effectiveImportantRules;
  }, [effectiveImportantRules]);

  const [isImportantRulesModalOpen, setIsImportantRulesModalOpen] = useState(false);
  const [importantRuleInitialDraft, setImportantRuleInitialDraft] =
    useState<PersonalMailImportantRuleDraft | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback(
    (
      type: 'success' | 'info' | 'error',
      text: string,
      options?: {
        actionLabel?: string;
        onAction?: () => void | Promise<void>;
        durationMs?: number;
      }
    ) => {
      setToast({
        type,
        text,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const duration = options?.durationMs ?? (options?.onAction ? 7000 : 3500);
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, duration);
    },
    []
  );

  // 一覧クイックメニューの開閉（画面端クランプ・Escape/リサイズで自動クローズ）
  const closeMailActionMenu = useCallback(() => {
    setMailActionMenu(null);
  }, []);

  const openMailActionMenuAt = useCallback(
    (mail: LocalPersonalMailRecord, desiredX: number, desiredY: number, flipAnchorTop?: number) => {
      const MENU_W = 268;
      const MENU_H = 340;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
      const x = Math.min(Math.max(8, desiredX), Math.max(8, vw - MENU_W - 8));
      let y = desiredY;
      if (y + MENU_H > vh - 8) {
        y =
          typeof flipAnchorTop === 'number'
            ? Math.max(8, flipAnchorTop - MENU_H - 6)
            : Math.max(8, desiredY - MENU_H);
      }
      setMailActionMenu({ mail, x, y });
    },
    []
  );

  const handleOpenMailRowMenu = useCallback(
    (mail: LocalPersonalMailRecord, e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (mailActionMenu?.mail.uidl === mail.uidl) {
        setMailActionMenu(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      openMailActionMenuAt(mail, rect.right - 268, rect.bottom + 6, rect.top);
    },
    [mailActionMenu, openMailActionMenuAt]
  );

  const handleOpenMailContextMenu = useCallback(
    (mail: LocalPersonalMailRecord, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      openMailActionMenuAt(mail, e.clientX, e.clientY);
    },
    [openMailActionMenuAt]
  );

  useEffect(() => {
    if (!mailActionMenu) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMailActionMenu(null);
    };
    const handleResize = () => setMailActionMenu(null);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [mailActionMenu]);

  // Blob URL クリーンアップ
  const revokePreviewBlobUrl = useCallback(() => {
    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current);
      previewBlobUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      revokePreviewBlobUrl();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [revokePreviewBlobUrl]);

  // サーバー同期フラグ（パターンA: UIDLごとの既読・スター・除外のみをサーバーと軽量同期）
  const serverFlagsMapRef = useRef<Map<string, PersonalMailFlagItem>>(new Map());
  const flagSyncSupportedRef = useRef<boolean>(true);

  const pushMailFlagsToServer = useCallback(
    async (items: PersonalMailFlagItem[]) => {
      if (!account || !accountId || impersonatorAdmin || !flagSyncSupportedRef.current || items.length === 0) {
        return;
      }
      // ローカルメモリマップへ即時反映
      for (const item of items) {
        if (!item.isRead && !item.isStarred && !item.isExcluded) {
          serverFlagsMapRef.current.delete(item.uidl);
        } else {
          serverFlagsMapRef.current.set(item.uidl, item);
        }
      }
      try {
        // 1リクエスト上限500件に合わせて分割送信
        for (let i = 0; i < items.length; i += 500) {
          const chunk = items.slice(i, i + 500);
          const res = await fetch(`${API_BASE_URL}/personal-mail/me/flags`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: chunk }),
          });
          if (res.status === 404) {
            flagSyncSupportedRef.current = false;
            break;
          }
        }
      } catch {
        // 通信一時エラー時は端末ローカル状態を維持し、次回同期時に再整合
      }
    },
    [account, accountId, impersonatorAdmin]
  );

  const refreshExcludeRules = useCallback(async (): Promise<PersonalMailExcludeRule[]> => {
    if (!account || !accountId || impersonatorAdmin) {
      return effectiveExcludeRulesRef.current;
    }
    const res = await fetchMyMailExcludeRules(userId);
    setPersonalExcludeRules(res.personalRules);
    setOrgExcludeRules(res.orgRules);
    setDisabledOrgRuleIds(res.disabledOrgRuleIds);
    setIsExcludeRulesLocalFallback(Boolean(res.isLocalFallback));
    const nextEffective = getEffectiveExcludeRules(
      res.personalRules,
      res.orgRules,
      res.disabledOrgRuleIds
    );
    effectiveExcludeRulesRef.current = nextEffective;
    return nextEffective;
  }, [account, accountId, impersonatorAdmin, userId]);

  const fetchAndApplyServerFlags = useCallback(
    async (currentLocalMails?: LocalPersonalMailRecord[]) => {
      if (!account || !accountId || impersonatorAdmin || !flagSyncSupportedRef.current) {
        return null;
      }
      try {
        const res = await fetch(`${API_BASE_URL}/personal-mail/me/flags`);
        if (res.status === 404) {
          flagSyncSupportedRef.current = false;
          return null;
        }
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data || !Array.isArray(data.flags)) return null;

        const nextMap = new Map<string, PersonalMailFlagItem>();
        for (const raw of data.flags) {
          const uidl = String(raw?.uidl || '').trim();
          if (!uidl) continue;
          const item: PersonalMailFlagItem = {
            uidl,
            isRead: Boolean(raw.isRead),
            isStarred: Boolean(raw.isStarred),
            isExcluded: Boolean(raw.isExcluded),
            updatedAt: raw.updatedAt,
          };
          if (item.isRead || item.isStarred || item.isExcluded) {
            nextMap.set(uidl, item);
          }
        }

        // サーバー側が初回（0件）かつ端末側に既にローカルフラグがある場合は移行アップロードして保護
        const baseList = currentLocalMails ?? (await loadLocalMails(userId, accountId));
        if (nextMap.size === 0 && baseList.length > 0) {
          const localFlagged: PersonalMailFlagItem[] = baseList
            .filter((m) => m.isRead || m.isStarred || m.isHiddenLocally)
            .slice(0, 500)
            .map((m) => ({
              uidl: m.uidl,
              isRead: m.isRead,
              isStarred: m.isStarred,
              isExcluded: m.isHiddenLocally,
            }));
          if (localFlagged.length > 0) {
            for (const item of localFlagged) {
              nextMap.set(item.uidl, item);
            }
            serverFlagsMapRef.current = nextMap;
            pushMailFlagsToServer(localFlagged);
            return baseList;
          }
        }

        serverFlagsMapRef.current = nextMap;
        const syncedList = await applyServerMailFlags(userId, accountId, nextMap);
        return syncedList;
      } catch {
        return null;
      }
    },
    [account, accountId, impersonatorAdmin, userId, pushMailFlagsToServer]
  );

  // IndexedDB から既存ローカルキャッシュを即時復元し、続けてサーバー同期フラグを反映
  useEffect(() => {
    let cancelled = false;
    if (!account || !accountId || impersonatorAdmin) {
      setIsInitialLoading(false);
      return;
    }

    flagSyncSupportedRef.current = true;
    serverFlagsMapRef.current = new Map();

    const hydrate = async () => {
      setIsInitialLoading(true);
      const [localList, meta, localSentList, localDraftList] = await Promise.all([
        loadLocalMails(userId, accountId),
        loadLocalMailMeta(userId, accountId),
        loadLocalSentMails(userId, accountId),
        loadLocalDrafts(userId, accountId),
      ]);
      if (cancelled) return;
      setMails(localList);
      setSentMails(localSentList);
      setDrafts(localDraftList);
      setSendPrefs(loadMailSendPreferences(userId));
      const loadedCleanupPrefs = loadExcludedCleanupPreferences(userId);
      setExcludedCleanupPrefs(loadedCleanupPrefs);
      setLastSyncedAt(meta?.lastSyncedAt || null);
      setServerTotalCount(typeof meta?.lastServerTotalCount === 'number' ? meta.lastServerTotalCount : null);
      setUnloadedServerCount(
        typeof meta?.unloadedServerCount === 'number' ? meta.unloadedServerCount : null
      );

      // サーバー同期フラグ・自動除外ルールを並列取得して反映（初回同期前に最新化しておく）
      const [syncedWithFlags, excludeRes] = await Promise.all([
        fetchAndApplyServerFlags(localList),
        fetchMyMailExcludeRules(userId),
      ]);
      if (cancelled) return;
      let nextMails = syncedWithFlags || localList;
      if (loadedCleanupPrefs.autoCleanupDays > 0) {
        const cleanupRes = await cleanupExcludedLocalMails(
          userId,
          accountId,
          loadedCleanupPrefs.autoCleanupDays
        );
        if (cleanupRes.removedCount > 0) {
          nextMails = cleanupRes.allMails;
        }
      }
      if (cancelled) return;
      setMails(nextMails);
      setPersonalExcludeRules(excludeRes.personalRules);
      setOrgExcludeRules(excludeRes.orgRules);
      setDisabledOrgRuleIds(excludeRes.disabledOrgRuleIds);
      setIsExcludeRulesLocalFallback(Boolean(excludeRes.isLocalFallback));
      effectiveExcludeRulesRef.current = getEffectiveExcludeRules(
        excludeRes.personalRules,
        excludeRes.orgRules,
        excludeRes.disabledOrgRuleIds
      );
      setIsInitialLoading(false);
    };

    hydrate();
    return () => {
      cancelled = true;
    };
  }, [userId, accountId, account, impersonatorAdmin, fetchAndApplyServerFlags]);

  // 定期チェック設定の同期およびバックグラウンド定期チェック完了時の画面即時反映
  useEffect(() => {
    setAutoCheckPrefs(loadMailAutoCheckPreferences(userId));

    const handlePrefsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.userId === userId && detail?.prefs) {
        setAutoCheckPrefs(detail.prefs);
      } else {
        setAutoCheckPrefs(loadMailAutoCheckPreferences(userId));
      }
    };

    const handleBackgroundSynced = (e: Event) => {
      const detail = (e as CustomEvent<BackgroundMailCheckResult>)?.detail;
      if (!detail || detail.status !== 'ok') return;
      if (detail.userId !== userId || detail.accountId !== accountId) return;
      if (Array.isArray(detail.mergedMails)) {
        setMails(detail.mergedMails);
      }
      if (detail.syncedAt) {
        setLastSyncedAt(detail.syncedAt);
      }
      if (typeof detail.serverTotalCount === 'number') {
        setServerTotalCount(detail.serverTotalCount);
      }
      if (typeof detail.unloadedServerCount === 'number') {
        setUnloadedServerCount(detail.unloadedServerCount);
      }
    };

    window.addEventListener('personal_mail_autocheck_prefs_updated', handlePrefsUpdated);
    window.addEventListener('personal_mail_background_synced', handleBackgroundSynced);
    return () => {
      window.removeEventListener('personal_mail_autocheck_prefs_updated', handlePrefsUpdated);
      window.removeEventListener('personal_mail_background_synced', handleBackgroundSynced);
    };
  }, [userId, accountId]);

  // 未読件数を親へ通知
  const visibleMails = useMemo(() => mails.filter((m) => !m.isHiddenLocally), [mails]);
  const unreadCount = useMemo(() => visibleMails.filter((m) => !m.isRead).length, [visibleMails]);

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [unreadCount, onUnreadCountChange]);

  // 新着ヘッダー同期（新しいメールを確認する専用）
  const handleSyncHeaders = useCallback(async () => {
    if (!account || !accountId || impersonatorAdmin || isSyncing || isLoadingOlder) return;
    setIsSyncing(true);
    setSyncError(null);
    enterPersonalMailBusySection();
    try {
      const purgedUidls = loadPurgedExcludedUidls(userId, accountId);
      const knownUidls = Array.from(new Set([...mails.map((m) => m.uidl), ...purgedUidls]));
      const res = await fetch(`${API_BASE_URL}/personal-mail/me/sync-headers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          knownUidls,
          limit: 80,
          mode: 'new',
        }),
      });

      if (res.status === 404) {
        setSyncError('メール中継APIがまだサーバーへ反映されていません。');
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `メール同期に失敗しました (${res.status})`);
      }

      const newHeaders: PersonalMailHeaderPayload[] = Array.isArray(data.headers) ? data.headers : [];
      const activeServerUidls: string[] = Array.isArray(data.activeServerUidls) ? data.activeServerUidls : [];
      const syncedAt: string = data.syncedAt || new Date().toISOString();
      const totalCount: number | undefined =
        typeof data.serverTotalCount === 'number' ? data.serverTotalCount : undefined;

      // 他端末での既読・スター・除外変更および最新の自動除外ルールを同時に最新化
      const [, latestEffectiveRules] = await Promise.all([
        fetchAndApplyServerFlags(),
        refreshExcludeRules(),
      ]);

      // 新着メールのみ自動重要・自動除外ルールを適用（既存メール・別端末で操作済みのUIDLは上書きしない）
      // 優先順位: ① 個人「自動重要ルール」（★自動付与・受信箱保持） ＞ ② 「自動除外ルール」（未読のまま除外）
      const existingUidlSet = new Set(knownUidls);
      const latestImportantRules = effectiveImportantRulesRef.current;
      const autoImportantFlags: PersonalMailFlagItem[] = [];
      const autoExcludedFlags: PersonalMailFlagItem[] = [];
      if (
        (latestImportantRules.length > 0 || latestEffectiveRules.length > 0) &&
        newHeaders.length > 0
      ) {
        for (const h of newHeaders) {
          const uidl = String(h.uidl || '');
          if (!uidl || existingUidlSet.has(uidl) || serverFlagsMapRef.current.has(uidl)) {
            continue;
          }
          if (
            latestImportantRules.length > 0 &&
            findMatchingImportantRule(h, latestImportantRules)
          ) {
            const flagItem: PersonalMailFlagItem = {
              uidl,
              isRead: false,
              isStarred: true,
              isExcluded: false,
            };
            serverFlagsMapRef.current.set(uidl, flagItem);
            autoImportantFlags.push(flagItem);
          } else if (
            latestEffectiveRules.length > 0 &&
            findMatchingExcludeRule(h, latestEffectiveRules)
          ) {
            const flagItem: PersonalMailFlagItem = {
              uidl,
              isRead: false,
              isStarred: false,
              isExcluded: true,
            };
            serverFlagsMapRef.current.set(uidl, flagItem);
            autoExcludedFlags.push(flagItem);
          }
        }
      }

      const merged = await mergeSyncedHeaders(
        userId,
        accountId,
        newHeaders,
        activeServerUidls,
        syncedAt,
        totalCount,
        serverFlagsMapRef.current
      );
      let finalMails = merged;
      if (excludedCleanupPrefs.autoCleanupDays > 0) {
        const cleanupRes = await cleanupExcludedLocalMails(
          userId,
          accountId,
          excludedCleanupPrefs.autoCleanupDays
        );
        if (cleanupRes.removedCount > 0) {
          finalMails = cleanupRes.allMails;
          if (selectedUidl && cleanupRes.removedUidls.includes(selectedUidl)) {
            setSelectedUidl(null);
          }
        }
      }
      setMails(finalMails);
      setLastSyncedAt(syncedAt);
      if (typeof totalCount === 'number') {
        setServerTotalCount(totalCount);
      }
      const remainingPurgedSet = new Set(
        prunePurgedExcludedUidls(userId, accountId, activeServerUidls)
      );
      const mergedUidls = new Set(finalMails.map((m) => m.uidl));
      if (activeServerUidls.length > 0) {
        setUnloadedServerCount(
          activeServerUidls.filter((u) => {
            const su = String(u);
            return !mergedUidls.has(su) && !remainingPurgedSet.has(su);
          }).length
        );
      } else if (typeof totalCount === 'number') {
        setUnloadedServerCount(
          Math.max(0, totalCount - finalMails.length - remainingPurgedSet.size)
        );
      }

      const autoFlagsToPush = [...autoImportantFlags, ...autoExcludedFlags];
      if (autoFlagsToPush.length > 0) {
        pushMailFlagsToServer(autoFlagsToPush);
      }

      recordPersonalMailSyncedNow(userId, accountId);

      if (newHeaders.length > 0) {
        const details: string[] = [];
        if (autoImportantFlags.length > 0) {
          details.push(`★重要 ${autoImportantFlags.length}件`);
        }
        if (autoExcludedFlags.length > 0) {
          details.push(`自動除外 ${autoExcludedFlags.length}件`);
        }
        if (details.length > 0) {
          showToast(
            'success',
            `${newHeaders.length}件の新着メールを取り込みました（${details.join(' / ')}）。`
          );
        } else {
          showToast('success', `${newHeaders.length}件の新着メールを取り込みました。`);
        }
      } else {
        showToast('info', '新着メールはありませんでした。');
      }
    } catch (err: any) {
      setSyncError(err?.message || 'メール同期中にエラーが発生しました。');
    } finally {
      releasePersonalMailSyncLock();
      setIsSyncing(false);
    }
  }, [
    account,
    accountId,
    impersonatorAdmin,
    isSyncing,
    isLoadingOlder,
    mails,
    userId,
    showToast,
    fetchAndApplyServerFlags,
    refreshExcludeRules,
    pushMailFlagsToServer,
    excludedCleanupPrefs.autoCleanupDays,
    selectedUidl,
  ]);

  // 保存済みの中で一番古いメールよりさらに過去の80件を読み込む
  const handleLoadOlderMails = useCallback(async () => {
    if (!account || !accountId || impersonatorAdmin || isSyncing || isLoadingOlder) return;
    setIsLoadingOlder(true);
    setSyncError(null);
    enterPersonalMailBusySection();
    try {
      const purgedUidls = loadPurgedExcludedUidls(userId, accountId);
      const knownUidls = Array.from(new Set([...mails.map((m) => m.uidl), ...purgedUidls]));
      // サーバー上に残っている保存済みメールのうち最古のものを基準にする（無ければ保存済み最古）
      const activeLoadedMails = mails.filter((m) => !m.missingOnServer);
      const oldestMail =
        activeLoadedMails.length > 0
          ? activeLoadedMails[activeLoadedMails.length - 1]
          : mails[mails.length - 1];

      const res = await fetch(`${API_BASE_URL}/personal-mail/me/sync-headers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          knownUidls,
          limit: 80,
          mode: 'older',
          beforeUidl: oldestMail?.uidl || undefined,
        }),
      });

      if (res.status === 404) {
        setSyncError('メール中継APIがまだサーバーへ反映されていません。');
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `過去メールの読み込みに失敗しました (${res.status})`);
      }

      const olderHeaders: PersonalMailHeaderPayload[] = Array.isArray(data.headers) ? data.headers : [];
      const activeServerUidls: string[] = Array.isArray(data.activeServerUidls) ? data.activeServerUidls : [];
      const syncedAt: string = data.syncedAt || new Date().toISOString();
      const totalCount: number | undefined =
        typeof data.serverTotalCount === 'number' ? data.serverTotalCount : undefined;

      // 初取得の過去メールにも有効な自動重要・自動除外ルールを適用（重要ルール優先・Web Push は送信しない）
      const existingUidlSet = new Set(knownUidls);
      const latestImportantRules = effectiveImportantRulesRef.current;
      const latestRules = effectiveExcludeRulesRef.current;
      const autoImportantFlags: PersonalMailFlagItem[] = [];
      const autoExcludedFlags: PersonalMailFlagItem[] = [];
      if ((latestImportantRules.length > 0 || latestRules.length > 0) && olderHeaders.length > 0) {
        for (const h of olderHeaders) {
          const uidl = String(h.uidl || '');
          if (!uidl || existingUidlSet.has(uidl) || serverFlagsMapRef.current.has(uidl)) {
            continue;
          }
          if (
            latestImportantRules.length > 0 &&
            findMatchingImportantRule(h, latestImportantRules)
          ) {
            const flagItem: PersonalMailFlagItem = {
              uidl,
              isRead: false,
              isStarred: true,
              isExcluded: false,
            };
            serverFlagsMapRef.current.set(uidl, flagItem);
            autoImportantFlags.push(flagItem);
          } else if (latestRules.length > 0 && findMatchingExcludeRule(h, latestRules)) {
            const flagItem: PersonalMailFlagItem = {
              uidl,
              isRead: false,
              isStarred: false,
              isExcluded: true,
            };
            serverFlagsMapRef.current.set(uidl, flagItem);
            autoExcludedFlags.push(flagItem);
          }
        }
      }

      const merged = await mergeSyncedHeaders(
        userId,
        accountId,
        olderHeaders,
        activeServerUidls,
        syncedAt,
        totalCount,
        serverFlagsMapRef.current
      );
      setMails(merged);
      setLastSyncedAt(syncedAt);
      if (typeof totalCount === 'number') {
        setServerTotalCount(totalCount);
      }

      const autoFlagsToPush = [...autoImportantFlags, ...autoExcludedFlags];
      if (autoFlagsToPush.length > 0) {
        pushMailFlagsToServer(autoFlagsToPush);
      }

      const remainingPurgedSet = new Set(
        prunePurgedExcludedUidls(userId, accountId, activeServerUidls)
      );
      const mergedUidls = new Set(merged.map((m) => m.uidl));
      const nextRemaining =
        activeServerUidls.length > 0
          ? activeServerUidls.filter((u) => {
              const su = String(u);
              return !mergedUidls.has(su) && !remainingPurgedSet.has(su);
            }).length
          : typeof totalCount === 'number'
          ? Math.max(0, totalCount - merged.length - remainingPurgedSet.size)
          : 0;
      setUnloadedServerCount(nextRemaining);

      if (olderHeaders.length > 0) {
        const details: string[] = [];
        if (autoImportantFlags.length > 0) {
          details.push(`★重要 ${autoImportantFlags.length}件`);
        }
        if (autoExcludedFlags.length > 0) {
          details.push(`自動除外 ${autoExcludedFlags.length}件`);
        }
        if (details.length > 0) {
          showToast(
            'success',
            `過去のメールをさらに ${olderHeaders.length}件 読み込みました（${details.join(' / ')}）。`
          );
        } else {
          showToast('success', `過去のメールをさらに ${olderHeaders.length}件 読み込みました。`);
        }
      } else if (nextRemaining > 0) {
        showToast(
          'info',
          '過去メールの追加取得に失敗しました。サーバー側への過去メール読込対応（mode: "older"）反映後に次の80件を読み込めます。'
        );
      } else {
        showToast('info', 'サーバー上のメールはすべて読み込み済みです。');
      }
    } catch (err: any) {
      setSyncError(err?.message || '過去メールの読み込み中にエラーが発生しました。');
    } finally {
      releasePersonalMailSyncLock();
      setIsLoadingOlder(false);
    }
  }, [account, accountId, impersonatorAdmin, isSyncing, isLoadingOlder, mails, userId, showToast, pushMailFlagsToServer]);

  // 既存の受信箱メールへ自動除外ルールを一括適用（未読状態 isRead は一切変更しない・重要ルール該当メールは除外しない）
  const applyExcludeRulesToExistingMails = useCallback(
    async (rulesToApply: PersonalMailExcludeRule[]): Promise<number> => {
      if (!accountId || !rulesToApply || rulesToApply.length === 0) return 0;
      const activeImportantRules = effectiveImportantRulesRef.current;
      const matched = mails.filter(
        (m) =>
          !m.isHiddenLocally &&
          Boolean(findMatchingExcludeRule(m, rulesToApply)) &&
          !(activeImportantRules.length > 0 && findMatchingImportantRule(m, activeImportantRules))
      );
      if (matched.length === 0) return 0;

      const targetUidls = matched.map((m) => m.uidl);
      const { allMails, updatedRecords } = await bulkExcludeLocalMails(userId, accountId, targetUidls);
      setMails(allMails);

      if (selectedUidl && targetUidls.includes(selectedUidl)) {
        setSelectedUidl(null);
      }

      const flagItems: PersonalMailFlagItem[] = matched.map((m) => ({
        uidl: m.uidl,
        isRead: m.isRead,
        isStarred: m.isStarred,
        isExcluded: true,
      }));
      pushMailFlagsToServer(flagItems);

      return updatedRecords.length;
    },
    [accountId, mails, userId, selectedUidl, pushMailFlagsToServer]
  );

  const handleCreatePersonalExcludeRule = useCallback(
    async (draft: PersonalMailExcludeRuleDraft, applyToExisting: boolean) => {
      const { rule, isLocalFallback } = await createMyMailExcludeRule(
        userId,
        draft,
        currentUser.name
      );
      setPersonalExcludeRules((prev) => [rule, ...prev.filter((r) => r.id !== rule.id)]);
      setIsExcludeRulesLocalFallback(isLocalFallback);
      if (applyToExisting && rule.isEnabled) {
        const count = await applyExcludeRulesToExistingMails([rule]);
        showToast(
          'success',
          count > 0
            ? `除外ルール「${rule.name}」を作成し、受信箱の ${count}件 を未読状態を維持して除外へ移動しました。`
            : `除外ルール「${rule.name}」を作成しました（該当する既存メールはありませんでした）。`
        );
      } else {
        showToast('success', `除外ルール「${rule.name}」を作成しました。`);
      }
    },
    [userId, currentUser.name, applyExcludeRulesToExistingMails, showToast]
  );

  const handleUpdatePersonalExcludeRule = useCallback(
    async (ruleId: string, draft: PersonalMailExcludeRuleDraft, applyToExisting: boolean) => {
      const { rule, isLocalFallback } = await updateMyMailExcludeRule(userId, ruleId, draft);
      setPersonalExcludeRules((prev) => prev.map((r) => (r.id === rule.id ? rule : r)));
      setIsExcludeRulesLocalFallback(isLocalFallback);
      if (applyToExisting && rule.isEnabled) {
        const count = await applyExcludeRulesToExistingMails([rule]);
        showToast(
          'success',
          count > 0
            ? `除外ルール「${rule.name}」を更新し、受信箱の ${count}件 を除外へ移動しました。`
            : `除外ルール「${rule.name}」を更新しました。`
        );
      } else {
        showToast('info', `除外ルール「${rule.name}」を更新しました。`);
      }
    },
    [userId, applyExcludeRulesToExistingMails, showToast]
  );

  const handleDeletePersonalExcludeRule = useCallback(
    async (ruleId: string) => {
      const { isLocalFallback } = await deleteMyMailExcludeRule(userId, ruleId);
      setPersonalExcludeRules((prev) => prev.filter((r) => r.id !== ruleId));
      setIsExcludeRulesLocalFallback(isLocalFallback);
      showToast('info', '個人除外ルールを削除しました。');
    },
    [userId, showToast]
  );

  const handleToggleOrgRuleOverride = useCallback(
    async (ruleId: string, isDisabled: boolean) => {
      const { disabledOrgRuleIds: nextIds, isLocalFallback } = await setMyOrgRuleOverride(
        userId,
        ruleId,
        isDisabled
      );
      setDisabledOrgRuleIds(nextIds);
      setIsExcludeRulesLocalFallback(isLocalFallback);
      showToast(
        'info',
        isDisabled
          ? 'この組織ルールを自分だけ OFF にしました（個人設定優先）。'
          : 'この組織ルールを自分用に ON へ戻しました。'
      );
    },
    [userId, showToast]
  );

  const handleApplyAllExcludeRulesToExisting = useCallback(async (): Promise<number> => {
    const count = await applyExcludeRulesToExistingMails(effectiveExcludeRules);
    if (count > 0) {
      showToast(
        'success',
        `受信箱の ${count}件 を未読状態を維持したまま「除外」タブへ移動しました。`
      );
    } else {
      showToast('info', '有効な除外ルールに一致する受信箱メールはありませんでした。');
    }
    return count;
  }, [applyExcludeRulesToExistingMails, effectiveExcludeRules, showToast]);

  const openExcludeRulesModal = useCallback(() => {
    setExcludeRuleInitialDraft(null);
    setIsExcludeRulesModalOpen(true);
    refreshExcludeRules();
  }, [refreshExcludeRules]);

  const openExcludeRuleFromMail = useCallback(
    (
      mail: LocalPersonalMailRecord,
      preset: 'fromAddress' | 'fromDomain' | 'subject' = 'fromAddress'
    ) => {
      setExcludeRuleInitialDraft(buildRuleDraftFromMail(mail, preset));
      setIsExcludeRulesModalOpen(true);
      refreshExcludeRules();
    },
    [refreshExcludeRules]
  );

  // リストのクイックメニュー／右クリックから「この差出人を即自動除外」（元に戻す対応）
  const handleQuickAutoExcludeSender = useCallback(
    async (mail: LocalPersonalMailRecord) => {
      if (!accountId || quickExcludingUidl) return;
      const fromList = normalizeMailAddressList(mail.from, mail.fromText);
      const primaryAddr = fromList[0]?.address?.trim() || '';
      if (!primaryAddr) {
        openExcludeRuleFromMail(mail, 'subject');
        return;
      }

      setQuickExcludingUidl(mail.uidl);
      try {
        const lowerAddr = primaryAddr.toLowerCase();
        // 同一差出人アドレス完全一致の有効な個人ルールが既に存在する場合は重複作成せず再利用
        const existingRule = personalExcludeRules.find(
          (r) =>
            r.isEnabled &&
            (r.conditions?.fromAddress || '').trim().toLowerCase() === lowerAddr &&
            !(r.conditions?.fromDomain || '').trim() &&
            !(r.conditions?.subjectContains || '').trim() &&
            !(r.conditions?.toOrCcContains || '').trim()
        );

        let targetRule = existingRule || null;
        let createdRule: PersonalMailExcludeRule | null = null;

        if (!targetRule) {
          const draft = buildRuleDraftFromMail(mail, 'fromAddress');
          const res = await createMyMailExcludeRule(userId, draft, currentUser.name);
          targetRule = res.rule;
          createdRule = res.rule;
          setPersonalExcludeRules((prev) => [
            res.rule,
            ...prev.filter((r) => r.id !== res.rule.id),
          ]);
          setIsExcludeRulesLocalFallback(res.isLocalFallback);
        }

        // 受信箱の同一条件メールを未読状態を維持したまま一括除外（重要ルール該当メールは保護）
        const activeImportantRules = effectiveImportantRulesRef.current;
        const matched = mails.filter(
          (m) =>
            !m.isHiddenLocally &&
            Boolean(findMatchingExcludeRule(m, [targetRule!])) &&
            !(activeImportantRules.length > 0 && findMatchingImportantRule(m, activeImportantRules))
        );

        const targetUidls = matched.map((m) => m.uidl);
        if (targetUidls.length > 0) {
          const { allMails } = await bulkExcludeLocalMails(userId, accountId, targetUidls);
          setMails(allMails);
          if (selectedUidl && targetUidls.includes(selectedUidl)) {
            setSelectedUidl(null);
          }
          const flagItems: PersonalMailFlagItem[] = matched.map((m) => ({
            uidl: m.uidl,
            isRead: m.isRead,
            isStarred: m.isStarred,
            isExcluded: true,
          }));
          pushMailFlagsToServer(flagItems);
        }

        const matchedImportant =
          activeImportantRules.length > 0 && Boolean(findMatchingImportantRule(mail, activeImportantRules));

        const summaryText = createdRule
          ? targetUidls.length > 0
            ? `「${primaryAddr}」を自動除外に登録し、受信箱の ${targetUidls.length}件 を除外しました。`
            : matchedImportant
            ? `「${primaryAddr}」を自動除外に登録しました（重要ルール該当メールは除外されません）。`
            : `「${primaryAddr}」を自動除外に登録しました。`
          : targetUidls.length > 0
          ? `既存の自動除外ルールを適用し、受信箱の ${targetUidls.length}件 を除外しました。`
          : `「${primaryAddr}」はすでに自動除外ルールに登録済みです。`;

        const canUndo = Boolean(createdRule || targetUidls.length > 0);
        showToast(
          'success',
          summaryText,
          canUndo
            ? {
                actionLabel: '元に戻す',
                durationMs: 7500,
                onAction: async () => {
                  try {
                    if (createdRule) {
                      const delRes = await deleteMyMailExcludeRule(userId, createdRule.id);
                      setPersonalExcludeRules((prev) =>
                        prev.filter((r) => r.id !== createdRule!.id)
                      );
                      setIsExcludeRulesLocalFallback(delRes.isLocalFallback);
                    }
                    if (targetUidls.length > 0) {
                      const { allMails: restoredAll } = await bulkRestoreLocalMails(
                        userId,
                        accountId,
                        targetUidls
                      );
                      setMails(restoredAll);
                      const restoreFlags: PersonalMailFlagItem[] = matched.map((m) => ({
                        uidl: m.uidl,
                        isRead: m.isRead,
                        isStarred: m.isStarred,
                        isExcluded: false,
                      }));
                      pushMailFlagsToServer(restoreFlags);
                    }
                    showToast('info', '自動除外を取り消し、元の状態へ戻しました。');
                  } catch (undoErr: any) {
                    showToast('error', undoErr?.message || '取り消し処理に失敗しました。');
                  }
                },
              }
            : undefined
        );
      } catch (err: any) {
        showToast('error', err?.message || '自動除外ルールの登録に失敗しました。');
      } finally {
        setQuickExcludingUidl(null);
      }
    },
    [
      accountId,
      quickExcludingUidl,
      openExcludeRuleFromMail,
      personalExcludeRules,
      userId,
      currentUser.name,
      mails,
      selectedUidl,
      pushMailFlagsToServer,
      showToast,
    ]
  );

  // 自動重要メールルール（個人専用）の保存（localStorage + User.preferences で他端末同期）
  const persistImportantRules = useCallback(
    async (nextRules: PersonalMailImportantRule[]) => {
      setPersonalImportantRules(nextRules);
      personalImportantRulesRef.current = nextRules;
      effectiveImportantRulesRef.current = getEffectiveImportantRules(nextRules);
      saveLocalImportantRules(userId, nextRules);
      if (onUpdateUser) {
        await onUpdateUser({
          ...currentUser,
          preferences: {
            ...(currentUser.preferences || {}),
            personalMailImportantRules: nextRules,
          },
        });
      }
    },
    [userId, onUpdateUser, currentUser]
  );

  // 既存メールへ自動重要ルールを一括適用（★付与・除外中だった場合は受信箱へ復帰。過去メールへのWeb Pushは送信しない）
  const applyImportantRulesToExistingMails = useCallback(
    async (rulesToApply: PersonalMailImportantRule[]): Promise<number> => {
      if (!accountId || !rulesToApply || rulesToApply.length === 0) return 0;
      const matched = mails.filter(
        (m) =>
          (!m.isStarred || m.isHiddenLocally) && Boolean(findMatchingImportantRule(m, rulesToApply))
      );
      if (matched.length === 0) return 0;

      const targetUidls = matched.map((m) => m.uidl);
      const { allMails, updatedRecords } = await bulkStarLocalMails(userId, accountId, targetUidls);
      setMails(allMails);

      const flagItems: PersonalMailFlagItem[] = matched.map((m) => ({
        uidl: m.uidl,
        isRead: m.isRead,
        isStarred: true,
        isExcluded: false,
      }));
      pushMailFlagsToServer(flagItems);

      return updatedRecords.length;
    },
    [accountId, mails, userId, pushMailFlagsToServer]
  );

  const handleCreateImportantRule = useCallback(
    async (draft: PersonalMailImportantRuleDraft, applyToExisting: boolean) => {
      const rule = createImportantRuleRecord(draft);
      const nextRules = [rule, ...personalImportantRulesRef.current.filter((r) => r.id !== rule.id)];
      await persistImportantRules(nextRules);
      if (applyToExisting && rule.isEnabled) {
        const count = await applyImportantRulesToExistingMails([rule]);
        showToast(
          'success',
          count > 0
            ? `重要ルール「${rule.name}」を作成し、既存メール ${count}件 に★を付与しました。`
            : `重要ルール「${rule.name}」を作成しました（該当する未付与メールはありませんでした）。`
        );
      } else {
        showToast('success', `重要ルール「${rule.name}」を作成しました。`);
      }
    },
    [persistImportantRules, applyImportantRulesToExistingMails, showToast]
  );

  const handleUpdateImportantRule = useCallback(
    async (ruleId: string, draft: PersonalMailImportantRuleDraft, applyToExisting: boolean) => {
      const currentList = personalImportantRulesRef.current;
      const target = currentList.find((r) => r.id === ruleId);
      if (!target) return;
      const updated = updateImportantRuleRecord(target, draft);
      const nextRules = currentList.map((r) => (r.id === ruleId ? updated : r));
      await persistImportantRules(nextRules);
      if (applyToExisting && updated.isEnabled) {
        const count = await applyImportantRulesToExistingMails([updated]);
        showToast(
          'success',
          count > 0
            ? `重要ルール「${updated.name}」を更新し、既存メール ${count}件 に★を付与しました。`
            : `重要ルール「${updated.name}」を更新しました。`
        );
      } else {
        showToast('info', `重要ルール「${updated.name}」を更新しました。`);
      }
    },
    [persistImportantRules, applyImportantRulesToExistingMails, showToast]
  );

  const handleDeleteImportantRule = useCallback(
    async (ruleId: string) => {
      const nextRules = personalImportantRulesRef.current.filter((r) => r.id !== ruleId);
      await persistImportantRules(nextRules);
      showToast('info', '自動重要ルールを削除しました。');
    },
    [persistImportantRules, showToast]
  );

  const handleApplyAllImportantRulesToExisting = useCallback(async (): Promise<number> => {
    const count = await applyImportantRulesToExistingMails(effectiveImportantRulesRef.current);
    if (count > 0) {
      showToast('success', `既存メール ${count}件 に★（重要）を付与しました。`);
    } else {
      showToast('info', '有効な重要ルールに一致する未付与メールはありませんでした。');
    }
    return count;
  }, [applyImportantRulesToExistingMails, showToast]);

  const openImportantRulesModal = useCallback(() => {
    setImportantRuleInitialDraft(null);
    setIsImportantRulesModalOpen(true);
  }, []);

  const openImportantRuleFromMail = useCallback((mail: LocalPersonalMailRecord) => {
    setImportantRuleInitialDraft(buildImportantRuleDraftFromMail(mail, 'fromAddress'));
    setIsImportantRulesModalOpen(true);
  }, []);

  // 初回ロード後、まだ1度も同期していない場合は自動で初回同期を1回実行
  const autoSyncedAccountRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !isInitialLoading &&
      account &&
      accountId &&
      !impersonatorAdmin &&
      autoSyncedAccountRef.current !== accountId
    ) {
      autoSyncedAccountRef.current = accountId;
      handleSyncHeaders();
    }
  }, [isInitialLoading, account, accountId, impersonatorAdmin, handleSyncHeaders]);

  const selectedMail = useMemo(
    () => mails.find((m) => m.uidl === selectedUidl) || null,
    [mails, selectedUidl]
  );

  const selectedSentMail = useMemo(
    () => sentMails.find((s) => s.id === selectedSentId) || null,
    [sentMails, selectedSentId]
  );

  const selfEmailsLower = useMemo(() => {
    const set = new Set<string>();
    if (account?.displayEmail) set.add(account.displayEmail.trim().toLowerCase());
    if (account?.mailUser && account.mailUser.includes('@')) {
      set.add(account.mailUser.trim().toLowerCase());
    }
    if (currentUser.email) set.add(currentUser.email.trim().toLowerCase());
    return set;
  }, [account?.displayEmail, account?.mailUser, currentUser.email]);

  // 本文オンデマンド取得
  const fetchMailBody = useCallback(
    async (mail: LocalPersonalMailRecord) => {
      if (!account || !accountId || impersonatorAdmin) return;
      setFetchingBodyUidl(mail.uidl);
      setBodyFetchError(null);
      enterPersonalMailBusySection();
      try {
        const res = await fetch(`${API_BASE_URL}/personal-mail/me/message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uidl: mail.uidl }),
        });

        const data = await res.json().catch(() => ({}));

        if (res.status === 404 || data.unavailableOnServer) {
          const updated = await patchLocalMailRecord(userId, accountId, mail.uidl, {
            missingOnServer: true,
            isRead: true,
          });
          if (updated) {
            setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? updated : m)));
            pushMailFlagsToServer([
              {
                uidl: updated.uidl,
                isRead: updated.isRead,
                isStarred: updated.isStarred,
                isExcluded: updated.isHiddenLocally,
              },
            ]);
          }
          setBodyFetchError(
            'このメールは本文受信前にPCのメールソフト等でサーバーから削除されたため、本文を取得できませんでした。'
          );
          return;
        }

        if (!res.ok || !data.message) {
          throw new Error(data.error || `本文の取得に失敗しました (${res.status})`);
        }

        const payload = data.message as PersonalMailBodyPayload;
        const fetchedAt = new Date().toISOString();
        const saved = await saveFetchedMailBody(userId, accountId, payload, fetchedAt);
        if (saved) {
          setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? saved : m)));
          setViewFormat(saved.htmlBody ? 'html' : 'text');
          pushMailFlagsToServer([
            {
              uidl: saved.uidl,
              isRead: saved.isRead,
              isStarred: saved.isStarred,
              isExcluded: saved.isHiddenLocally,
            },
          ]);
        }
      } catch (err: any) {
        setBodyFetchError(err?.message || 'メール本文の読み込みに失敗しました。');
      } finally {
        releasePersonalMailSyncLock();
        setFetchingBodyUidl((curr) => (curr === mail.uidl ? null : curr));
      }
    },
    [account, accountId, impersonatorAdmin, userId, pushMailFlagsToServer]
  );

  const handleSelectMail = useCallback(
    async (mail: LocalPersonalMailRecord) => {
      setSelectedSentId(null);
      setSelectedUidl(mail.uidl);
      setBodyFetchError(null);
      setAllowExternalImages(false);
      setViewFormat(mail.htmlBody ? 'html' : 'text');

      if (!mail.bodyFetched && !mail.missingOnServer) {
        fetchMailBody(mail);
      } else if (!mail.isRead) {
        const updated = await patchLocalMailRecord(userId, accountId, mail.uidl, { isRead: true });
        if (updated) {
          setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? updated : m)));
          pushMailFlagsToServer([
            {
              uidl: updated.uidl,
              isRead: updated.isRead,
              isStarred: updated.isStarred,
              isExcluded: updated.isHiddenLocally,
            },
          ]);
        }
      }
    },
    [fetchMailBody, userId, accountId, pushMailFlagsToServer]
  );

  const handleToggleRead = async (mail: LocalPersonalMailRecord) => {
    const nextRead = !mail.isRead;
    const updated = await patchLocalMailRecord(userId, accountId, mail.uidl, { isRead: nextRead });
    if (updated) {
      setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? updated : m)));
      pushMailFlagsToServer([
        {
          uidl: updated.uidl,
          isRead: updated.isRead,
          isStarred: updated.isStarred,
          isExcluded: updated.isHiddenLocally,
        },
      ]);
    }
  };

  const handleToggleStar = async (mail: LocalPersonalMailRecord, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const nextStar = !mail.isStarred;
    const updated = await patchLocalMailRecord(userId, accountId, mail.uidl, { isStarred: nextStar });
    if (updated) {
      setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? updated : m)));
      pushMailFlagsToServer([
        {
          uidl: updated.uidl,
          isRead: updated.isRead,
          isStarred: updated.isStarred,
          isExcluded: updated.isHiddenLocally,
        },
      ]);
    }
  };

  const handleToggleExclude = async (mail: LocalPersonalMailRecord, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const nextExcluded = !mail.isHiddenLocally;
    const updated = await patchLocalMailRecord(userId, accountId, mail.uidl, {
      isHiddenLocally: nextExcluded,
      ...(nextExcluded ? { isRead: true } : {}),
    });
    if (updated) {
      setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? updated : m)));
      pushMailFlagsToServer([
        {
          uidl: updated.uidl,
          isRead: updated.isRead,
          isStarred: updated.isStarred,
          isExcluded: updated.isHiddenLocally,
        },
      ]);
    }
    if (selectedUidl === mail.uidl) {
      setSelectedUidl(null);
    }
    showToast(
      'info',
      nextExcluded
        ? 'メールを「除外」へ移動しました（メールサーバー上には残ります）。'
        : 'メールを除外から通常一覧へ戻しました。'
    );
  };

  const handleClearLocalCache = async () => {
    await clearLocalMailCacheForUser(userId);
    setMails([]);
    setSentMails([]);
    setDrafts([]);
    setSelectedUidl(null);
    setSelectedSentId(null);
    setLastSyncedAt(null);
    setServerTotalCount(null);
    setUnloadedServerCount(null);
    setIsClearConfirmOpen(false);
    showToast('success', 'この端末に保存されていたメール・送信済み・下書きをすべて消去しました。');
  };

  // メール作成・返信・全員返信・転送ハンドラ
  const openNewCompose = () => {
    setComposeSeed({
      mode: 'new',
      autoBccSelf: sendPrefs.autoBccSelfDefault,
    });
    setIsComposeOpen(true);
  };

  const openReplyCompose = (mail: LocalPersonalMailRecord, replyAll: boolean) => {
    const primaryReply = extractPrimaryReplyAddress(mail);
    const toList: string[] = [];
    const ccList: string[] = [];
    const seen = new Set<string>();

    const pushUnique = (target: string[], addr: string) => {
      const clean = addr.trim();
      const lower = clean.toLowerCase();
      if (!clean || seen.has(lower)) return;
      seen.add(lower);
      target.push(clean);
    };

    if (primaryReply) {
      pushUnique(toList, primaryReply);
    }

    if (replyAll) {
      const origTo = normalizeMailAddressList(mail.to, mail.toText);
      const origCc = normalizeMailAddressList(mail.cc, mail.ccText);
      for (const item of origTo) {
        if (!selfEmailsLower.has(item.address.toLowerCase())) {
          pushUnique(ccList, item.address);
        }
      }
      for (const item of origCc) {
        if (!selfEmailsLower.has(item.address.toLowerCase())) {
          pushUnique(ccList, item.address);
        }
      }
    }

    const baseSubject = (mail.subject || '').trim();
    const replySubject = /^re:\s*/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`;
    setComposeSeed({
      mode: replyAll ? 'replyAll' : 'reply',
      to: toList.join(', '),
      cc: ccList.join(', '),
      autoBccSelf: sendPrefs.autoBccSelfDefault,
      subject: replySubject,
      textBody: quoteOriginalMailText(mail),
      inReplyTo: mail.messageId,
      references: mail.messageId,
    });
    setIsComposeOpen(true);
  };

  const openForwardCompose = (mail: LocalPersonalMailRecord) => {
    const baseSubject = (mail.subject || '').trim();
    const fwdSubject = /^(fwd|fw):\s*/i.test(baseSubject) ? baseSubject : `Fwd: ${baseSubject}`;
    setComposeSeed({
      mode: 'forward',
      autoBccSelf: sendPrefs.autoBccSelfDefault,
      subject: fwdSubject,
      textBody: formatForwardMailText(mail),
    });
    setIsComposeOpen(true);
  };

  const openForwardFromSent = (sent: LocalSentMailRecord) => {
    const baseSubject = (sent.subject || '').trim();
    const fwdSubject = /^(fwd|fw):\s*/i.test(baseSubject) ? baseSubject : `Fwd: ${baseSubject}`;
    const body = [
      '---------- 送信済みメッセージ ----------',
      `宛先: ${sent.to.join(', ')}`,
      sent.cc.length > 0 ? `CC: ${sent.cc.join(', ')}` : '',
      `送信日時: ${formatMailFullDateJst(sent.sentAt)}`,
      `件名: ${sent.subject}`,
      '',
      sent.textBody,
    ]
      .filter((line, idx, arr) => !(line === '' && idx < 4 && arr[idx - 1] !== ''))
      .join('\n');

    setComposeSeed({
      mode: 'forward',
      autoBccSelf: sendPrefs.autoBccSelfDefault,
      subject: fwdSubject,
      textBody: body,
    });
    setIsComposeOpen(true);
  };

  const openDraftInCompose = (draft: LocalMailDraftRecord) => {
    setComposeSeed({
      draftId: draft.id,
      mode: draft.mode,
      to: draft.to,
      cc: draft.cc,
      bcc: draft.bcc,
      autoBccSelf: draft.autoBccSelf,
      subject: draft.subject,
      textBody: draft.textBody,
      inReplyTo: draft.inReplyTo,
      references: draft.references,
    });
    setIsComposeOpen(true);
  };

  const handleDeleteDraftItem = async (draftId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await deleteLocalDraft(userId, accountId, draftId);
    setDrafts((prev) => prev.filter((d) => d.id !== draftId));
    showToast('info', '下書きを削除しました。');
  };

  const handleDeleteSentItem = async (sentId: string) => {
    await deleteLocalSentMail(userId, accountId, sentId);
    setSentMails((prev) => prev.filter((s) => s.id !== sentId));
    if (selectedSentId === sentId) {
      setSelectedSentId(null);
    }
    showToast('info', 'この端末の送信済み履歴から削除しました。');
  };

  const openPrefsModal = () => {
    setPrefsDraftSignature(sendPrefs.signature);
    setPrefsDraftAutoBcc(sendPrefs.autoBccSelfDefault);
    setPrefsDraftInterval(autoCheckPrefs.intervalMinutes);
    setPrefsDraftToastOnNew(autoCheckPrefs.showToastOnNewMail);
    setPrefsDraftPushOnImportant(autoCheckPrefs.pushOnImportantMail);
    setPrefsDraftAutoCleanupDays(excludedCleanupPrefs.autoCleanupDays);
    setIsConfirmingCleanup(false);
    setIsPrefsModalOpen(true);
  };

  // メール設定モーダルから手動クリーンアップを実行
  const handleRunExcludedCleanup = async () => {
    if (!accountId || isRunningCleanup) return;
    setIsRunningCleanup(true);
    try {
      const res = await cleanupExcludedLocalMails(userId, accountId, cleanupMode);
      setIsConfirmingCleanup(false);
      if (res.removedCount > 0) {
        setMails(res.allMails);
        if (selectedUidl && res.removedUidls.includes(selectedUidl)) {
          setSelectedUidl(null);
        }
        showToast(
          'success',
          `除外メール ${res.removedCount}件 をこの端末からクリーンアップしました（メールサーバー上の原本は維持されます）。`
        );
      } else {
        showToast('info', '選択条件に該当する除外メールはありませんでした。');
      }
    } catch (err: any) {
      showToast('error', err?.message || '除外メールのクリーンアップに失敗しました。');
    } finally {
      setIsRunningCleanup(false);
    }
  };

  const handleSaveSendPrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextSend: PersonalMailSendPreferences = {
      signature: prefsDraftSignature,
      autoBccSelfDefault: prefsDraftAutoBcc,
    };
    const nextAutoCheck: PersonalMailAutoCheckPreferences = {
      intervalMinutes: prefsDraftInterval,
      showToastOnNewMail: prefsDraftInterval === 5 ? prefsDraftToastOnNew : false,
      pushOnImportantMail: prefsDraftInterval === 5 ? prefsDraftPushOnImportant : false,
    };
    const nextCleanup: PersonalMailExcludedCleanupPreferences = {
      autoCleanupDays: prefsDraftAutoCleanupDays,
    };
    saveMailSendPreferences(userId, nextSend);
    saveMailAutoCheckPreferences(userId, nextAutoCheck);
    saveExcludedCleanupPreferences(userId, nextCleanup);
    setSendPrefs(nextSend);
    setAutoCheckPrefs(nextAutoCheck);
    setExcludedCleanupPrefs(nextCleanup);
    setIsPrefsModalOpen(false);

    let autoCleanedCount = 0;
    if (nextCleanup.autoCleanupDays > 0 && accountId) {
      const cleanupRes = await cleanupExcludedLocalMails(
        userId,
        accountId,
        nextCleanup.autoCleanupDays
      );
      if (cleanupRes.removedCount > 0) {
        autoCleanedCount = cleanupRes.removedCount;
        setMails(cleanupRes.allMails);
        if (selectedUidl && cleanupRes.removedUidls.includes(selectedUidl)) {
          setSelectedUidl(null);
        }
      }
    }

    const tags: string[] = [];
    if (nextAutoCheck.intervalMinutes === 5) {
      tags.push(
        nextAutoCheck.pushOnImportantMail ? '5分定期チェック・重要★Web Push ON' : '5分定期チェック ON'
      );
    }
    if (nextCleanup.autoCleanupDays > 0) {
      tags.push(
        autoCleanedCount > 0
          ? `除外自動整理(${nextCleanup.autoCleanupDays}日)・${autoCleanedCount}件整理済み`
          : `除外自動整理(${nextCleanup.autoCleanupDays}日) ON`
      );
    }
    showToast(
      'success',
      tags.length > 0 ? `メール設定を保存しました（${tags.join(' / ')}）。` : 'メール設定を保存しました。'
    );
  };

  // 添付ファイル取得（プレビューまたはダウンロード）
  const handleFetchAttachment = async (
    mail: LocalPersonalMailRecord,
    att: MailAttachmentMeta,
    mode: 'preview' | 'download'
  ) => {
    if (loadingAttachmentIdx !== null) return;
    setLoadingAttachmentIdx(att.index);
    try {
      const res = await fetch(`${API_BASE_URL}/personal-mail/me/attachment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uidl: mail.uidl,
          attachmentIndex: att.index,
        }),
      });

      if (res.status === 404) {
        const err = await res.json().catch(() => ({}));
        if (err.unavailableOnServer) {
          await patchLocalMailRecord(userId, accountId, mail.uidl, { missingOnServer: true });
          setMails((prev) => prev.map((m) => (m.uidl === mail.uidl ? { ...m, missingOnServer: true } : m)));
          showToast('error', 'サーバーから既に削除されているため添付ファイルを取得できませんでした。');
          return;
        }
        throw new Error(err.error || '添付ファイルが見つかりませんでした。');
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `添付ファイルの取得に失敗しました (${res.status})`);
      }

      const blob = await res.blob();
      const safeName = sanitizeDownloadFilename(att.filename);

      if (mode === 'download') {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = safeName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 5000);
        return;
      }

      // プレビュー（既存 FilePreviewModal を再利用）
      revokePreviewBlobUrl();
      const blobUrl = URL.createObjectURL(blob);
      previewBlobUrlRef.current = blobUrl;
      setPreviewFile({
        id: `mail-att-${mail.uidl}-${att.index}`,
        name: safeName,
        size: formatFileSize(att.size || blob.size),
        url: blobUrl,
        type: att.contentType || blob.type || 'application/octet-stream',
      });
    } catch (err: any) {
      showToast('error', err?.message || '添付ファイルの読み込みに失敗しました。');
    } finally {
      setLoadingAttachmentIdx(null);
    }
  };

  // クイック予定登録モーダル起動（長文メールも途切れにくいよう10,000文字まで取り込み）
  const openQuickEventModal = (mail: LocalPersonalMailRecord) => {
    const fullPlain = getMailPlainText(mail);
    const EVENT_BODY_LIMIT = 10000;
    const bodyExcerpt =
      fullPlain.length > EVENT_BODY_LIMIT
        ? `${fullPlain.slice(0, EVENT_BODY_LIMIT)}\n…（長文のため一部省略）`
        : fullPlain;
    setEventTitle(mail.subject || 'メールからの予定');
    setEventDate(getLocalDateStr(new Date()));
    setEventStartTime('10:00');
    setEventEndTime('11:00');
    setEventAllDay(false);
    setEventType('personal');
    setEventMemo(
      `【メールより登録】\n差出人: ${mail.fromText}\n受信日時: ${formatMailFullDateJst(mail.date)}\n\n${bodyExcerpt}`
    );
    setIsQuickEventOpen(true);
  };

  const handleCreateQuickEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddEvent || !eventTitle.trim()) return;
    setIsSavingEvent(true);
    try {
      const startIso = eventAllDay
        ? ensureJstIsoString(`${eventDate}T00:00:00+09:00`)
        : ensureJstIsoString(`${eventDate}T${eventStartTime}:00+09:00`);
      const endIso = eventAllDay
        ? ensureJstIsoString(`${eventDate}T23:59:00+09:00`)
        : ensureJstIsoString(`${eventDate}T${eventEndTime}:00+09:00`);

      await onAddEvent({
        title: eventTitle.trim(),
        start: startIso,
        end: endIso,
        isAllDay: eventAllDay,
        type: eventType,
        officeId: currentUser.officeId,
        office: currentUser.office,
        divisionId: currentUser.divisionId,
        division: currentUser.division,
        attendees: [currentUser],
        createdBy: currentUser,
        createdById: String(currentUser.id),
        memo: eventMemo,
        isGoogleSynced: false,
      });

      setIsQuickEventOpen(false);
      showToast('success', 'カレンダーへ予定を追加しました。');
    } catch (err: any) {
      showToast('error', err?.message || '予定の登録に失敗しました。');
    } finally {
      setIsSavingEvent(false);
    }
  };

  // 除外済み一覧
  const excludedMails = useMemo(() => mails.filter((m) => m.isHiddenLocally), [mails]);

  // 絞り込み一覧（受信箱）
  const filteredMails = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sourceList = filterMode === 'excluded' ? excludedMails : visibleMails;
    return sourceList.filter((m) => {
      if (filterMode === 'starred' && !m.isStarred) return false;
      if (filterMode === 'attachments') {
        const hasRealAtt = m.bodyFetched
          ? getDisplayableAttachments(m.attachments).length > 0
          : Boolean(m.hasAttachments);
        if (!hasRealAtt) return false;
      }
      if (!q) return true;
      const haystack = [m.subject, m.fromText, m.toText, getMailPlainText(m)].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [visibleMails, excludedMails, filterMode, searchQuery]);

  // 送信済み統合一覧（この端末の送信履歴 + 他端末等から自動BCCで受信した自分の送信控えを Message-ID 重複排除して統合）
  const combinedSentItems = useMemo(() => {
    type SentListItem =
      | { kind: 'local'; timestamp: number; record: LocalSentMailRecord }
      | { kind: 'bcc'; timestamp: number; record: LocalPersonalMailRecord };

    const localMsgIds = new Set<string>();
    const items: SentListItem[] = [];

    for (const rec of sentMails) {
      const normId = normalizeMessageId(rec.messageId);
      if (normId) localMsgIds.add(normId);
      items.push({ kind: 'local', timestamp: rec.timestamp || 0, record: rec });
    }

    for (const mail of mails) {
      if (!isSelfSentBccCopy(mail, selfEmailsLower)) continue;
      const normId = normalizeMessageId(mail.messageId);
      if (normId && localMsgIds.has(normId)) continue;
      items.push({ kind: 'bcc', timestamp: mail.timestamp || 0, record: mail });
    }

    items.sort((a, b) => b.timestamp - a.timestamp);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;

    return items.filter((item) => {
      if (item.kind === 'local') {
        const r = item.record;
        return [r.subject, r.to.join(' '), r.cc.join(' '), r.textBody].join(' ').toLowerCase().includes(q);
      }
      const m = item.record;
      return [m.subject, m.toText, m.ccText || '', getMailPlainText(m)].join(' ').toLowerCase().includes(q);
    });
  }, [sentMails, mails, selfEmailsLower, searchQuery]);

  // 下書き絞り込み
  const filteredDrafts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return drafts;
    return drafts.filter((d) =>
      [d.subject, d.to, d.cc, d.textBody].join(' ').toLowerCase().includes(q)
    );
  }, [drafts, searchQuery]);

  // サニタイズ済みHTML（sandboxed iframe srcDoc）
  const sanitizedHtml = useMemo(() => {
    if (!selectedMail?.htmlBody || viewFormat !== 'html') return null;
    return buildSafeMailSrcDoc(selectedMail.htmlBody, { allowExternalImages });
  }, [selectedMail?.htmlBody, viewFormat, allowExternalImages]);

  // タスク化モーダル用初期本文（HTMLのみのメールもプレーンテキスト抽出し、長文は30,000文字まで全文取り込み）
  const quickTaskDescription = useMemo(() => {
    if (!selectedMail) return '';
    const fullPlain = getMailPlainText(selectedMail);
    const TASK_BODY_LIMIT = 30000;
    const snippet =
      fullPlain.length > TASK_BODY_LIMIT
        ? `${fullPlain.slice(0, TASK_BODY_LIMIT)}\n…（長文のため一部省略）`
        : fullPlain;
    return `【メールから作成】\n差出人: ${selectedMail.fromText}\n受信日時: ${formatMailFullDateJst(
      selectedMail.date
    )}\n\n${snippet}`;
  }, [selectedMail]);

  // 代理ログイン中は閲覧禁止
  if (impersonatorAdmin) {
    return (
      <div className="flex-1 bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center">
          <ShieldCheck className="w-6 h-6 text-amber-600" />
        </div>
        <h2 className="text-base font-bold text-slate-900">代理表示中は個人メールを閲覧できません</h2>
        <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
          プライバシー保護のため、他メンバーの画面を代理表示している間は個人メール機能を利用できません。ご自身の管理者アカウントへ復帰してからご利用ください。
        </p>
      </div>
    );
  }

  // 未割り当て状態
  if (!account || !account.isEnabled) {
    return (
      <div className="flex-1 bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 flex items-center justify-center">
          <Mail className="w-6 h-6 text-slate-400" />
        </div>
        <h2 className="text-base font-bold text-slate-900">メールアカウントが割り当てられていません</h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          管理者メニューの「個人メール連携」からアカウントが割り当てられると、ここで会社メールを受信・確認できるようになります。
        </p>
      </div>
    );
  }

  const mailtoHref = selectedMail ? buildSafeMailtoHref(selectedMail) : null;
  const remainingOlderCount =
    typeof unloadedServerCount === 'number'
      ? Math.max(0, unloadedServerCount)
      : typeof serverTotalCount === 'number'
      ? Math.max(0, serverTotalCount - mails.length)
      : 0;
  const nextBatchCount = Math.min(80, remainingOlderCount || 80);

  return (
    <div className="flex-1 min-w-0 flex flex-col gap-3">
      {/* ヘッダーバー */}
      <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Mail className="w-5 h-5 text-indigo-600 shrink-0" />
              <span>メール</span>
            </h2>
            <span className="text-xs font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md truncate max-w-[240px] sm:max-w-xs">
              {account.displayEmail || account.mailUser}
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase whitespace-nowrap">
              {account.protocol} 読み取り専用
            </span>
            {unreadCount > 0 && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-600 text-white whitespace-nowrap">
                未読 {unreadCount}件
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span>最終同期: {lastSyncedAt ? formatMailFullDateJst(lastSyncedAt) : '未同期'}</span>
            {typeof serverTotalCount === 'number' && (
              <span>サーバー上: {serverTotalCount}件</span>
            )}
            <span>端末保存: {visibleMails.length}件</span>
            <button
              type="button"
              onClick={openPrefsModal}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                autoCheckPrefs.intervalMinutes === 5
                  ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                  : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
              }`}
              title="クリックして定期チェック・通知設定を変更"
            >
              <Clock className="w-3 h-3" />
              <span>
                定期チェック: {autoCheckPrefs.intervalMinutes === 5 ? '5分ごと' : 'OFF'}
                {autoCheckPrefs.intervalMinutes === 5 && autoCheckPrefs.pushOnImportantMail
                  ? '・★Push'
                  : ''}
              </span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openNewCompose}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
          >
            <PenSquare className="w-3.5 h-3.5" />
            <span>新規作成</span>
          </button>
          <button
            type="button"
            onClick={handleSyncHeaders}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? '確認中...' : '新着を確認'}
          </button>
          <button
            type="button"
            onClick={openImportantRulesModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 transition-colors cursor-pointer whitespace-nowrap"
            title="自動重要メール（★自動付与・重要メールWeb Push対象）の個人ルール設定"
          >
            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
            <span className="hidden sm:inline">重要ルール</span>
            {effectiveImportantRules.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white">
                {effectiveImportantRules.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={openExcludeRulesModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 transition-colors cursor-pointer whitespace-nowrap"
            title="メール自動除外ルールの設定（全社・拠点・個人 / 個人設定優先）"
          >
            <Filter className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">除外ルール</span>
            {effectiveExcludeRules.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-indigo-600 text-white">
                {effectiveExcludeRules.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={openPrefsModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            title="定期チェック・新着通知・メール署名・自分宛て自動BCCの設定"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden md:inline">メール設定</span>
          </button>
          <button
            type="button"
            onClick={() => setIsClearConfirmOpen(true)}
            disabled={mails.length === 0 && sentMails.length === 0 && drafts.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
            title="この端末のブラウザ（IndexedDB）に保存されているメールキャッシュを完全消去します"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">端末データ消去</span>
          </button>
        </div>
      </div>

      {/* フロート通知（トースト・同期エラー：画面レイアウトを動かさず右下へ浮遊表示） */}
      {(toast || syncError) && (
        <div className="fixed bottom-5 right-4 sm:right-6 z-50 flex flex-col gap-2 w-[calc(100%-2rem)] max-w-md pointer-events-none">
          {syncError && (
            <div className="pointer-events-auto rounded-xl border border-rose-200 bg-rose-50/95 backdrop-blur-xs px-4 py-3 text-xs text-rose-800 shadow-lg flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span className="leading-snug">{syncError}</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="p-1 hover:bg-rose-100 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {toast && (
            <div
              className={`pointer-events-auto rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg backdrop-blur-xs flex items-center justify-between gap-2 ${
                toast.type === 'success'
                  ? 'bg-emerald-50/95 border-emerald-200 text-emerald-800'
                  : toast.type === 'error'
                  ? 'bg-rose-50/95 border-rose-200 text-rose-800'
                  : 'bg-slate-800/95 border-slate-700 text-white'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {toast.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : toast.type === 'error' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                ) : (
                  <Info className="w-4 h-4 shrink-0 text-sky-300" />
                )}
                <span className="leading-snug">{toast.text}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      const fn = toast.onAction;
                      setToast(null);
                      fn?.();
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      toast.type === 'success'
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : toast.type === 'error'
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'bg-white/20 text-white hover:bg-white/30'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{toast.actionLabel}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setToast(null)}
                  className="p-0.5 opacity-75 hover:opacity-100 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* メイン2ペイン */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden flex flex-col lg:flex-row min-h-[560px] lg:h-[calc(100dvh-230px)]">
        {/* 左ペイン: メール一覧 */}
        <div
          className={`${
            selectedMail || selectedSentMail ? 'hidden lg:flex' : 'flex'
          } flex-col w-full lg:w-[360px] xl:w-[400px] lg:border-r border-slate-200 shrink-0 min-h-0`}
        >
          {/* フォルダ切替（受信箱 / 送信済み / 下書き）＆ 検索＆フィルタ */}
          <div className="p-3 border-b border-slate-100 space-y-2.5 bg-slate-50/70">
            <div className="grid grid-cols-3 gap-1 bg-slate-200/70 p-0.5 rounded-xl text-[11px] font-bold">
              <button
                type="button"
                onClick={() => {
                  setFolderMode('inbox');
                  setSelectedSentId(null);
                }}
                className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                  folderMode === 'inbox'
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Inbox className="w-3.5 h-3.5 shrink-0" />
                <span>受信箱</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFolderMode('sent');
                  setSelectedUidl(null);
                }}
                className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                  folderMode === 'sent'
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>送信済み</span>
                {combinedSentItems.length > 0 && (
                  <span className="text-[10px] text-slate-400">({combinedSentItems.length})</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFolderMode('drafts');
                  setSelectedUidl(null);
                  setSelectedSentId(null);
                }}
                className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                  folderMode === 'drafts'
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileEdit className="w-3.5 h-3.5 shrink-0" />
                <span>下書き</span>
                {drafts.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-700 text-[10px]">
                    {drafts.length}
                  </span>
                )}
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  folderMode === 'sent'
                    ? '宛先・件名・本文を検索...'
                    : folderMode === 'drafts'
                    ? '下書きを検索...'
                    : '件名・差出人・受信済み本文を検索...'
                }
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {folderMode === 'inbox' && (
              <div className="grid grid-cols-4 gap-1 bg-slate-200/60 p-0.5 rounded-lg text-[11px] font-bold">
                {(
                  [
                    { id: 'all', label: 'すべて' },
                    { id: 'starred', label: 'スター' },
                    { id: 'attachments', label: '添付' },
                    {
                      id: 'excluded',
                      label: excludedMails.length > 0 ? `除外 (${excludedMails.length})` : '除外',
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterMode(tab.id)}
                    className={`py-1 px-1 rounded-md transition-colors cursor-pointer whitespace-nowrap truncate ${
                      filterMode === tab.id
                        ? 'bg-white text-indigo-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            {folderMode === 'inbox' && filterMode === 'excluded' && excludedMails.length > 0 && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px]">
                <span className="text-slate-600 font-medium truncate">
                  除外中 {excludedMails.length}件
                  {excludedCleanupPrefs.autoCleanupDays > 0
                    ? `（${excludedCleanupPrefs.autoCleanupDays}日自動整理）`
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={openPrefsModal}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>クリーンアップ</span>
                </button>
              </div>
            )}
          </div>

          {/* リスト本体 */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {folderMode === 'sent' ? (
              combinedSentItems.length === 0 ? (
                <div className="py-16 px-6 text-center space-y-2 text-xs text-slate-400">
                  <Send className="w-8 h-8 mx-auto text-slate-300" />
                  <p className="font-medium text-slate-500">送信済みメールはまだありません</p>
                  <p className="text-[11px]">
                    「新規作成」や「返信」から送信したメール、または別端末からの自動BCC控えがここに表示されます。
                  </p>
                </div>
              ) : (
                combinedSentItems.map((item) => {
                  if (item.kind === 'local') {
                    const rec = item.record;
                    const isSelected = selectedSentId === rec.id;
                    return (
                      <div
                        key={`local-${rec.id}`}
                        onClick={() => {
                          setSelectedUidl(null);
                          setSelectedSentId(rec.id);
                        }}
                        className={`px-3.5 py-3 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-indigo-50/90 border-l-4 border-l-indigo-600'
                            : 'bg-white hover:bg-slate-50 border-l-4 border-l-transparent'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 truncate">
                            宛先: {rec.to.join(', ')}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {rec.attachments.length > 0 && (
                              <Paperclip className="w-3 h-3 text-slate-400" />
                            )}
                            <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
                              {formatMailListDateJst(rec.sentAt)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <p className="text-xs font-medium text-slate-700 truncate">
                            {rec.subject || '(件名なし)'}
                          </p>
                          {rec.autoBccSelf && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0 whitespace-nowrap">
                              BCC控え有
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-[10px] text-slate-400 truncate">
                          {(rec.textBody || '').replace(/\s+/g, ' ').slice(0, 65) || '(本文なし)'}
                        </div>
                      </div>
                    );
                  }
                  const mail = item.record;
                  const isSelected = selectedUidl === mail.uidl;
                  return (
                    <div
                      key={`bcc-${mail.uidl}`}
                      onClick={() => handleSelectMail(mail)}
                      className={`px-3.5 py-3 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-indigo-50/90 border-l-4 border-l-indigo-600'
                          : 'bg-white hover:bg-slate-50 border-l-4 border-l-transparent'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          宛先: {mail.toText || '(宛先不明)'}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {mail.hasAttachments && <Paperclip className="w-3 h-3 text-slate-400" />}
                          <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
                            {formatMailListDateJst(mail.date)}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-slate-700 truncate">
                          {mail.subject || '(件名なし)'}
                        </p>
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 shrink-0 whitespace-nowrap">
                          BCC受信控え
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] text-slate-400 truncate">
                        {mail.bodyFetched
                          ? (mail.textBody || '').replace(/\s+/g, ' ').slice(0, 65) || '(本文保存済み)'
                          : '選択時に本文を受信'}
                      </div>
                    </div>
                  );
                })
              )
            ) : folderMode === 'drafts' ? (
              filteredDrafts.length === 0 ? (
                <div className="py-16 px-6 text-center space-y-2 text-xs text-slate-400">
                  <FileEdit className="w-8 h-8 mx-auto text-slate-300" />
                  <p className="font-medium text-slate-500">下書きはありません</p>
                  <p className="text-[11px]">作成画面で「下書き保存」を押すとこの端末に一時保存されます。</p>
                </div>
              ) : (
                filteredDrafts.map((draft) => (
                  <div
                    key={draft.id}
                    onClick={() => openDraftInCompose(draft)}
                    className="px-3.5 py-3 cursor-pointer hover:bg-indigo-50/50 transition-colors bg-white"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 truncate">
                        宛先: {draft.to || '(未入力)'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
                          {formatMailListDateJst(draft.updatedAt)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteDraftItem(draft.id, e)}
                          className="p-0.5 text-slate-300 hover:text-rose-600 rounded cursor-pointer"
                          title="下書きを削除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-1 text-xs font-medium text-indigo-700 truncate">
                      {draft.subject || '(件名なし)'}
                    </p>
                    <div className="mt-1 text-[10px] text-slate-400 truncate">
                      {(draft.textBody || '').replace(/\s+/g, ' ').slice(0, 65) || '(本文未入力)'}
                    </div>
                  </div>
                ))
              )
            ) : isInitialLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
                <span>ローカルキャッシュを読み込み中...</span>
              </div>
            ) : filteredMails.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-2 text-xs text-slate-400">
                <Inbox className="w-8 h-8 mx-auto text-slate-300" />
                <p className="font-medium text-slate-500">
                  {filterMode === 'excluded'
                    ? '除外されたメールはありません'
                    : visibleMails.length === 0
                    ? '受信メールはまだありません'
                    : '条件に一致するメールがありません'}
                </p>
                {filterMode !== 'excluded' && visibleMails.length === 0 && (
                  <p className="text-[11px]">右上の「新着を確認」を押すとメール一覧を取得します。</p>
                )}
              </div>
            ) : (
              filteredMails.map((mail) => {
                const isSelected = selectedUidl === mail.uidl;
                const isMenuOpen = mailActionMenu?.mail.uidl === mail.uidl;
                const senderName = extractSenderDisplay(mail);
                return (
                  <div
                    key={mail.uidl}
                    onClick={() => handleSelectMail(mail)}
                    onContextMenu={(e) => handleOpenMailContextMenu(mail, e)}
                    className={`group px-3.5 py-3 cursor-pointer transition-colors relative ${
                      isMenuOpen
                        ? 'bg-indigo-50/80 ring-1 ring-inset ring-indigo-300 border-l-4 border-l-indigo-500'
                        : isSelected
                        ? 'bg-indigo-50/90 border-l-4 border-l-indigo-600'
                        : !mail.isRead
                        ? 'bg-white hover:bg-slate-50 border-l-4 border-l-indigo-400/70'
                        : 'bg-slate-50/30 hover:bg-slate-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {!mail.isRead && (
                          <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0" />
                        )}
                        <span
                          className={`text-xs truncate ${
                            !mail.isRead ? 'font-bold text-slate-900' : 'font-medium text-slate-700'
                          }`}
                        >
                          {senderName}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {(mail.bodyFetched
                          ? getDisplayableAttachments(mail.attachments).length > 0
                          : mail.hasAttachments) && (
                          <Paperclip className="w-3 h-3 text-slate-400" />
                        )}
                        <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
                          {formatMailListDateJst(mail.date)}
                        </span>
                      </div>
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p
                        className={`text-xs truncate ${
                          !mail.isRead ? 'font-bold text-slate-900' : 'text-slate-700'
                        }`}
                      >
                        {mail.subject || '(件名なし)'}
                      </p>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => handleToggleStar(mail, e)}
                          className={`p-0.5 rounded hover:bg-amber-50 cursor-pointer ${
                            mail.isStarred ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'
                          }`}
                          title={mail.isStarred ? 'スター解除' : 'スターを付ける'}
                        >
                          <Star className={`w-3.5 h-3.5 ${mail.isStarred ? 'fill-amber-400' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleToggleExclude(mail, e)}
                          className={`p-0.5 rounded cursor-pointer transition-colors ${
                            mail.isHiddenLocally
                              ? 'text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700'
                              : 'text-slate-300 hover:bg-slate-200/70 hover:text-slate-700'
                          }`}
                          title={
                            mail.isHiddenLocally
                              ? '除外を解除して通常一覧へ戻す'
                              : '除外へ移動（メールサーバー上には残ります）'
                          }
                        >
                          {mail.isHiddenLocally ? (
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleOpenMailRowMenu(mail, e)}
                          className={`p-0.5 rounded cursor-pointer transition-colors ${
                            isMenuOpen
                              ? 'bg-indigo-100 text-indigo-700'
                              : 'text-slate-300 hover:bg-slate-200/80 hover:text-slate-700 group-hover:text-slate-500'
                          }`}
                          title="クイックメニュー（自動除外・自動重要・操作 / PCでは右クリックでも開けます）"
                          aria-label="メールのクイックメニューを開く"
                        >
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
                      {mail.bodyFetched ? (
                        <span className="truncate text-slate-500">
                          {getMailPlainText(mail).replace(/\s+/g, ' ').slice(0, 60) || '(本文保存済み)'}
                        </span>
                      ) : mail.missingOnServer ? (
                        <span className="text-amber-600 font-medium">サーバー削除済み（本文未取得）</span>
                      ) : (
                        <span className="text-slate-400">選択時に本文を受信</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {/* 保存済みメール最下部：さらに過去のメールを読み込むボタン */}
            {folderMode === 'inbox' && filterMode !== 'excluded' && !isInitialLoading && visibleMails.length > 0 && (
              <div className="p-3 bg-slate-50/70">
                {remainingOlderCount > 0 ? (
                  <button
                    type="button"
                    onClick={handleLoadOlderMails}
                    disabled={isLoadingOlder || isSyncing}
                    className="w-full py-2.5 px-3 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 disabled:opacity-50 text-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                  >
                    {isLoadingOlder ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>過去のメールを読み込み中...</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-4 h-4" />
                        <span>さらに読み込む（次の{nextBatchCount}件 / 残り{remainingOlderCount}件）</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="py-1 text-center text-[11px] text-slate-400">
                    サーバー上のメールをすべて読み込み済みです
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 右ペイン: メール詳細（受信メールまたはローカル送信済みメール） */}
        <div
          className={`${
            selectedMail || selectedSentMail ? 'flex' : 'hidden lg:flex'
          } flex-1 flex-col min-w-0 min-h-0 bg-white`}
        >
          {selectedSentMail ? (
            <>
              {/* 送信済み詳細アクションバー */}
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedSentId(null)}
                    className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    一覧
                  </button>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
                    <Send className="w-3.5 h-3.5" />
                    送信済み（この端末の控え）
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openForwardFromSent(selectedSentMail)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Forward className="w-3.5 h-3.5" />
                    <span>転送・再作成</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSentItem(selectedSentMail.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>履歴削除</span>
                  </button>
                </div>
              </div>

              <div className="px-5 py-4 border-b border-slate-100 space-y-2 shrink-0">
                <h3 className="text-base font-bold text-slate-900 leading-snug break-words">
                  {selectedSentMail.subject || '(件名なし)'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <span className="font-bold text-slate-400">差出人</span>
                  <span className="text-slate-700 font-mono break-all">{selectedSentMail.from}</span>
                  <span className="font-bold text-slate-400">宛先</span>
                  <span className="text-slate-800 font-mono break-all">{selectedSentMail.to.join(', ')}</span>
                  {selectedSentMail.cc.length > 0 && (
                    <>
                      <span className="font-bold text-slate-400">CC</span>
                      <span className="text-slate-600 font-mono break-all">{selectedSentMail.cc.join(', ')}</span>
                    </>
                  )}
                  {selectedSentMail.bcc.length > 0 && (
                    <>
                      <span className="font-bold text-slate-400">BCC</span>
                      <span className="text-slate-600 font-mono break-all">
                        {selectedSentMail.bcc.join(', ')}
                        {selectedSentMail.autoBccSelf ? '（自分宛て自動BCC含む）' : ''}
                      </span>
                    </>
                  )}
                  <span className="font-bold text-slate-400">送信日時</span>
                  <span className="text-slate-500">{formatMailFullDateJst(selectedSentMail.sentAt)}</span>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-800 bg-slate-50/60 border border-slate-100 rounded-xl p-4">
                  {selectedSentMail.textBody || '(本文なし)'}
                </pre>

                {selectedSentMail.attachments.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Paperclip className="w-4 h-4 text-indigo-600" />
                      送信した添付ファイル（{selectedSentMail.attachments.length}件・メタ情報のみ記録）
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {selectedSentMail.attachments.map((att, idx) => (
                        <div
                          key={`${selectedSentMail.id}-att-${idx}`}
                          className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                        >
                          <FileText className="w-4 h-4 text-indigo-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-800 truncate">{att.filename}</div>
                            <div className="text-[10px] text-slate-400">{formatFileSize(att.size)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : !selectedMail ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 space-y-2">
              <MailOpen className="w-10 h-10 text-slate-200" />
              <p className="text-sm font-medium text-slate-500">メールを選択して本文を表示</p>
              <p className="text-xs text-slate-400 max-w-sm">
                選択したメールの本文だけをオンデマンドで受信し、この端末のブラウザ内へ保存します。右上の「新規作成」からメール送信も行えます。
              </p>
            </div>
          ) : (
            <>
              {/* 詳細アクションバー */}
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedUidl(null)}
                    className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    一覧
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleRead(selectedMail)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-white hover:text-indigo-700 border border-transparent hover:border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                    title={selectedMail.isRead ? '未読に戻す' : '既読にする'}
                  >
                    {selectedMail.isRead ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{selectedMail.isRead ? '未読にする' : '既読にする'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleStar(selectedMail)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-transparent hover:bg-white hover:border-slate-200 transition-colors cursor-pointer whitespace-nowrap ${
                      selectedMail.isStarred ? 'text-amber-600' : 'text-slate-600'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${selectedMail.isStarred ? 'fill-amber-400 text-amber-500' : ''}`} />
                    <span>スター</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleExclude(selectedMail)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-transparent hover:bg-white hover:border-slate-200 transition-colors cursor-pointer whitespace-nowrap ${
                      selectedMail.isHiddenLocally
                        ? 'text-indigo-600 hover:text-indigo-800'
                        : 'text-slate-500 hover:text-rose-600'
                    }`}
                    title={
                      selectedMail.isHiddenLocally
                        ? '除外を解除して通常一覧へ戻します'
                        : '除外タブへ移動します（メールサーバー上からは削除されません）'
                    }
                  >
                    {selectedMail.isHiddenLocally ? (
                      <>
                        <ArchiveRestore className="w-3.5 h-3.5" />
                        <span>除外を解除</span>
                      </>
                    ) : (
                      <>
                        <Archive className="w-3.5 h-3.5" />
                        <span>除外</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openImportantRuleFromMail(selectedMail)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-amber-700 hover:bg-amber-50 hover:text-amber-800 border border-transparent hover:border-amber-200 transition-colors cursor-pointer whitespace-nowrap"
                    title="このメールの差出人・ドメイン・件名から自動重要（★）ルールを作成します"
                  >
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                    <span className="hidden sm:inline">自動重要</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openExcludeRuleFromMail(selectedMail)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-white hover:text-indigo-700 border border-transparent hover:border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                    title="このメールの差出人・ドメイン・件名から自動除外ルールを作成します"
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">自動除外</span>
                  </button>
                  {selectedMail.bodyFetched && !selectedMail.missingOnServer && (
                    <button
                      type="button"
                      onClick={() => fetchMailBody(selectedMail)}
                      disabled={fetchingBodyUidl === selectedMail.uidl}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-white hover:text-indigo-700 border border-transparent hover:border-slate-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      title="サーバーからこのメールの本文を再取得します"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${fetchingBodyUidl === selectedMail.uidl ? 'animate-spin' : ''}`}
                      />
                      <span className="hidden sm:inline">再取得</span>
                    </button>
                  )}
                </div>

                {/* 返信・転送・TERAPO連携アクション */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openReplyCompose(selectedMail, false)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors cursor-pointer whitespace-nowrap"
                    title="TERAPOから差出人へ返信"
                  >
                    <Reply className="w-3.5 h-3.5" />
                    <span>返信</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openReplyCompose(selectedMail, true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-700 bg-white hover:bg-indigo-50 border border-indigo-200 transition-colors cursor-pointer whitespace-nowrap"
                    title="TERAPOから全員へ返信"
                  >
                    <ReplyAll className="w-3.5 h-3.5" />
                    <span>全員に返信</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openForwardCompose(selectedMail)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                    title="TERAPOからこのメールを転送"
                  >
                    <Forward className="w-3.5 h-3.5" />
                    <span>転送</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsQuickTaskOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors cursor-pointer whitespace-nowrap"
                    title="このメールの内容からプロジェクトタスクを作成"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>タスク化</span>
                  </button>
                  {onAddEvent && (
                    <button
                      type="button"
                      onClick={() => openQuickEventModal(selectedMail)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-colors cursor-pointer whitespace-nowrap"
                      title="このメールの内容からカレンダーへ予定を登録"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      <span>予定に追加</span>
                    </button>
                  )}
                  {mailtoHref && (
                    <a
                      href={mailtoHref}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
                      title="PC/スマホの外部メールソフトを起動して返信"
                    >
                      <span>外部メーラー</span>
                    </a>
                  )}
                </div>
              </div>

              {/* ヘッダーメタ情報 */}
              <div className="px-5 py-4 border-b border-slate-100 space-y-2 shrink-0">
                <h3 className="text-base font-bold text-slate-900 leading-snug break-words">
                  {selectedMail.subject || '(件名なし)'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <span className="font-bold text-slate-400">差出人</span>
                  <span className="text-slate-800 font-medium break-all">{selectedMail.fromText}</span>
                  {selectedMail.toText && (
                    <>
                      <span className="font-bold text-slate-400">宛先</span>
                      <span className="text-slate-600 break-all">{selectedMail.toText}</span>
                    </>
                  )}
                  {selectedMail.ccText && (
                    <>
                      <span className="font-bold text-slate-400">CC</span>
                      <span className="text-slate-600 break-all">{selectedMail.ccText}</span>
                    </>
                  )}
                  <span className="font-bold text-slate-400">日時</span>
                  <span className="text-slate-500">{formatMailFullDateJst(selectedMail.date)}</span>
                </div>

                {/* HTML / テキスト切替 & 外部画像ブロック通知 */}
                {selectedMail.bodyFetched && (
                  <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                    {selectedMail.htmlBody ? (
                      <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
                        <button
                          type="button"
                          onClick={() => setViewFormat('html')}
                          className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                            viewFormat === 'html' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-500'
                          }`}
                        >
                          HTML表示
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewFormat('text')}
                          className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                            viewFormat === 'text' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-500'
                          }`}
                        >
                          テキスト表示
                        </button>
                      </div>
                    ) : (
                      <span />
                    )}

                    {sanitizedHtml && sanitizedHtml.blockedExternalImageCount > 0 && !allowExternalImages && (
                      <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                        <ImageIcon className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>外部画像 {sanitizedHtml.blockedExternalImageCount}件を非表示中</span>
                        <button
                          type="button"
                          onClick={() => setAllowExternalImages(true)}
                          className="font-bold underline text-amber-900 hover:text-indigo-700 cursor-pointer"
                        >
                          画像を表示
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 本文エリア */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {fetchingBodyUidl === selectedMail.uidl ? (
                  <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                    <span>メールサーバーから本文を受信しています...</span>
                  </div>
                ) : bodyFetchError ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">{bodyFetchError}</p>
                    </div>
                    {!selectedMail.missingOnServer && (
                      <button
                        type="button"
                        onClick={() => fetchMailBody(selectedMail)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 cursor-pointer"
                      >
                        本文を再取得する
                      </button>
                    )}
                  </div>
                ) : !selectedMail.bodyFetched ? (
                  <div className="py-12 text-center space-y-3 text-xs text-slate-500">
                    <p>
                      {selectedMail.missingOnServer
                        ? 'このメールはサーバーから既に削除されているため本文を取得できません。'
                        : '本文が未受信です。下のボタンから本文を取得できます。'}
                    </p>
                    {!selectedMail.missingOnServer && (
                      <button
                        type="button"
                        onClick={() => fetchMailBody(selectedMail)}
                        className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700 cursor-pointer"
                      >
                        本文を受信する
                      </button>
                    )}
                  </div>
                ) : viewFormat === 'html' && sanitizedHtml ? (
                  <iframe
                    title={`mail-body-${selectedMail.uidl}`}
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    referrerPolicy="no-referrer"
                    srcDoc={sanitizedHtml.srcDoc}
                    className="w-full min-h-[380px] h-[52vh] border border-slate-200 rounded-xl bg-white"
                  />
                ) : getMailPlainText(selectedMail) ? (
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-800 bg-slate-50/60 border border-slate-100 rounded-xl p-4">
                    {getMailPlainText(selectedMail)}
                  </pre>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-3">
                    <span>(本文が取得できませんでした。転送・会議招待形式の場合は再取得をお試しください)</span>
                    {!selectedMail.missingOnServer && (
                      <button
                        type="button"
                        onClick={() => fetchMailBody(selectedMail)}
                        disabled={fetchingBodyUidl === selectedMail.uidl}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-bold cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${fetchingBodyUidl === selectedMail.uidl ? 'animate-spin' : ''}`}
                        />
                        本文を再取得する
                      </button>
                    )}
                  </div>
                )}

                {/* 添付ファイル一覧（HTML本文内埋め込みCID画像は除外） */}
                {selectedMail.bodyFetched &&
                  getDisplayableAttachments(selectedMail.attachments).length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                        <Paperclip className="w-4 h-4 text-indigo-600" />
                        添付ファイル（{getDisplayableAttachments(selectedMail.attachments).length}件）
                      </div>
                      {selectedMail.missingOnServer && (
                        <p className="text-[11px] text-amber-700">
                          ※ サーバー上からメールが既に削除されている場合、添付ファイルのオンデマンド取得はできません。
                        </p>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {getDisplayableAttachments(selectedMail.attachments).map((att) => {
                          const isBusy = loadingAttachmentIdx === att.index;
                          return (
                            <div
                              key={`${selectedMail.uidl}-att-${att.index}`}
                              className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <FileText className="w-4 h-4 text-indigo-500 shrink-0" />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-slate-800 truncate" title={att.filename}>
                                    {att.filename || `添付_${att.index + 1}`}
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    {formatFileSize(att.size)}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleFetchAttachment(selectedMail, att, 'preview')}
                                  disabled={isBusy}
                                  className="px-2 py-1 rounded-lg text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
                                >
                                  {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '表示'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleFetchAttachment(selectedMail, att, 'download')}
                                  disabled={isBusy}
                                  className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                                  title="ダウンロード"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* プライバシー案内フッター */}
      <div className="text-[11px] text-slate-400 flex items-center gap-1.5 px-1">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>
          メール本文・添付・件名はサーバーへ保存されず端末内のみに保存されます（既読・スター・除外の状態のみ端末間で同期／ログアウト時に端末内データは自動消去）。
        </span>
      </div>

      {/* 既存プレビューモーダル（PDF / Excel / Word / 画像 / テキスト） */}
      <FilePreviewModal
        isOpen={Boolean(previewFile)}
        onClose={() => {
          setPreviewFile(null);
          revokePreviewBlobUrl();
        }}
        file={previewFile}
      />

      {/* プロジェクトタスク化モーダル */}
      {selectedMail && (
        <QuickTaskFromSourceModal
          isOpen={isQuickTaskOpen}
          onClose={() => setIsQuickTaskOpen(false)}
          currentUser={currentUser}
          allUsers={allUsers}
          initialTitle={selectedMail.subject || 'メール対応'}
          initialDescription={quickTaskDescription}
          initialTags={['メール']}
          sourceLabel="メールからプロジェクトタスクを作成"
          onCreated={() => {
            showToast('success', 'プロジェクトタスクを作成しました。');
          }}
        />
      )}

      {/* クイック予定登録モーダル */}
      {isQuickEventOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setIsQuickEventOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <CalendarPlus className="w-4 h-4 text-emerald-600" />
                メールからカレンダーへ予定を追加
              </h4>
              <button
                type="button"
                onClick={() => setIsQuickEventOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateQuickEvent} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">予定タイトル *</label>
                <input
                  type="text"
                  required
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">日付 (JST) *</label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">種別</label>
                  <select
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value as EventType)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="personal">個人予定</option>
                    <option value="meeting">打合せ・会議</option>
                    <option value="visitor">来客・訪問</option>
                    <option value="business_trip">出張</option>
                    <option value="inspection">点検</option>
                    <option value="construction">工事</option>
                    <option value="repair">修理</option>
                  </select>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={eventAllDay}
                  onChange={(e) => setEventAllDay(e.target.checked)}
                  className="rounded text-indigo-600"
                />
                終日予定にする
              </label>
              {!eventAllDay && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">開始時刻</label>
                    <input
                      type="time"
                      value={eventStartTime}
                      onChange={(e) => setEventStartTime(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">終了時刻</label>
                    <input
                      type="time"
                      value={eventEndTime}
                      onChange={(e) => setEventEndTime(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block font-bold text-slate-700 mb-1">メモ</label>
                <textarea
                  rows={4}
                  value={eventMemo}
                  onChange={(e) => setEventMemo(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsQuickEventOpen(false)}
                  className="px-4 py-2 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={isSavingEvent}
                  className="px-4 py-2 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
                >
                  {isSavingEvent && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  カレンダーへ登録
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ローカルキャッシュ消去確認モーダル */}
      {isClearConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setIsClearConfirmOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-rose-600" />
              端末内のメールデータを消去しますか？
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              このブラウザ（IndexedDB）に保存されている受信メール一覧・本文・送信済み履歴・下書きをすべて削除します。メールサーバー上の元メール、同期済みの既読・スター・除外状態、および署名設定は維持されます。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleClearLocalCache}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer"
              >
                消去する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* メール作成・返信・転送モーダル */}
      <MailComposeModal
        isOpen={isComposeOpen}
        onClose={() => setIsComposeOpen(false)}
        currentUser={currentUser}
        allUsers={allUsers}
        account={account}
        seed={composeSeed}
        sendPrefs={sendPrefs}
        onSent={(record, deletedDraftId) => {
          setSentMails((prev) => [record, ...prev]);
          if (deletedDraftId) {
            setDrafts((prev) => prev.filter((d) => d.id !== deletedDraftId));
          }
          showToast(
            'success',
            record.autoBccSelf
              ? 'メールを送信しました（自分宛て自動BCC控えも送信済み）。'
              : 'メールを送信しました。'
          );
        }}
        onDraftSaved={(savedDraft) => {
          setDrafts((prev) => {
            const exists = prev.some((d) => d.id === savedDraft.id);
            const next = exists
              ? prev.map((d) => (d.id === savedDraft.id ? savedDraft : d))
              : [savedDraft, ...prev];
            return [...next].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          });
          showToast('info', '下書きをこの端末に保存しました。');
        }}
      />

      {/* 署名・送信設定モーダル */}
      {isPrefsModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setIsPrefsModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Settings className="w-4 h-4 text-indigo-600" />
                メール設定（定期チェック・通知・クリーンアップ・送信）
              </h4>
              <button
                type="button"
                onClick={() => setIsPrefsModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSendPrefs} className="p-5 space-y-4 text-xs overflow-y-auto">
              {/* 定期チェック・新着通知設定 */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-3">
                <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                  <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>メール定期チェック（自動新着確認）</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPrefsDraftInterval(0)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      prefsDraftInterval === 0
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    OFF（手動のみ）
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrefsDraftInterval(5)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      prefsDraftInterval === 5
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50'
                    }`}
                  >
                    5分ごとに自動確認
                  </button>
                </div>
                <p className="text-[11px] text-indigo-900/80 leading-relaxed">
                  ON にすると、カレンダーや日報など他の画面を開いている間も 5分ごとに新着メールを裏側で確認し、サイドバーの未読件数を自動更新します（アクティブなタブのみ実行・複数タブ重複防止付き）。
                </p>

                <div
                  className={`pt-2 border-t border-indigo-200/70 space-y-1 ${
                    prefsDraftInterval === 0 ? 'opacity-50' : ''
                  }`}
                >
                  <label
                    className={`flex items-center gap-2 font-bold text-indigo-950 ${
                      prefsDraftInterval === 0 ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={prefsDraftInterval === 0}
                      checked={prefsDraftInterval === 5 && prefsDraftToastOnNew}
                      onChange={(e) => setPrefsDraftToastOnNew(e.target.checked)}
                      className="rounded text-indigo-600"
                    />
                    <Bell className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>新着メール到着時に画面右下へトースト通知を表示する</span>
                  </label>
                  <p className="text-[11px] text-indigo-900/75 leading-relaxed pl-6">
                    自動除外ルールに該当したメールは通知対象外です（初期値 OFF・この端末に保存）。
                  </p>
                </div>

                <div
                  className={`pt-2 border-t border-indigo-200/70 space-y-1.5 ${
                    prefsDraftInterval === 0 ? 'opacity-50' : ''
                  }`}
                >
                  <label
                    className={`flex items-center gap-2 font-bold text-amber-950 ${
                      prefsDraftInterval === 0 ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={prefsDraftInterval === 0}
                      checked={prefsDraftInterval === 5 && prefsDraftPushOnImportant}
                      onChange={(e) => setPrefsDraftPushOnImportant(e.target.checked)}
                      className="rounded text-amber-600"
                    />
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500 shrink-0" />
                    <span>重要メール（★）の新着時のみ Web Push 通知を送る（差出人＋件名）</span>
                  </label>
                  <p className="text-[11px] text-indigo-900/75 leading-relaxed pl-6">
                    ブラウザ起動中の定期チェックと連動し、個人「重要ルール」に一致した新着メールのみ Web Push を送信します（同一メールの重複通知・過去メール通知は防止）。
                  </p>
                  {prefsDraftInterval === 5 &&
                    prefsDraftPushOnImportant &&
                    typeof Notification !== 'undefined' &&
                    Notification.permission !== 'granted' && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 ml-6 leading-relaxed">
                        ※ ブラウザのプッシュ通知が未許可です。左メニューの「個人設定」→「通知設定」からプッシュ通知を有効にしてください。
                      </p>
                    )}
                </div>
              </div>

              {/* 除外メールのクリーンアップ（この端末の除外一覧整理） */}
              {(() => {
                const older30Count = filterExcludedMailsForCleanup(mails, 'older_than_30d').length;
                const missingCount = filterExcludedMailsForCleanup(mails, 'missing_on_server').length;
                const targetCount = filterExcludedMailsForCleanup(mails, cleanupMode).length;
                return (
                  <div className="rounded-xl border border-rose-200/90 bg-rose-50/40 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-rose-950">
                        <Trash2 className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>除外メールのクリーンアップ（端末整理）</span>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-rose-200 text-rose-700 whitespace-nowrap">
                        除外中 {excludedMails.length}件
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-600">
                      <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                        30日以上前: <strong className="text-slate-800">{older30Count}件</strong>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                        サーバー削除済: <strong className="text-slate-800">{missingCount}件</strong>
                      </span>
                    </div>

                    {/* 手動クリーンアップ */}
                    <div className="space-y-2">
                      <label className="block text-[11px] font-bold text-slate-700">
                        手動クリーンアップの対象
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <select
                          value={cleanupMode}
                          onChange={(e) => {
                            setCleanupMode(e.target.value as ExcludedMailCleanupMode);
                            setIsConfirmingCleanup(false);
                          }}
                          className="flex-1 px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-400"
                        >
                          <option value="older_than_30d">30日以上前の除外メール</option>
                          <option value="older_than_7d">7日以上前の除外メール</option>
                          <option value="missing_on_server">サーバー削除済みの除外メール</option>
                          <option value="all">すべての除外メール（全件）</option>
                        </select>
                        <button
                          type="button"
                          disabled={targetCount === 0 || isRunningCleanup}
                          onClick={() => setIsConfirmingCleanup(true)}
                          className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>今すぐ整理 ({targetCount}件)</span>
                        </button>
                      </div>

                      {isConfirmingCleanup && targetCount > 0 && (
                        <div className="rounded-xl bg-white border border-rose-300 p-2.5 space-y-2 shadow-xs">
                          <p className="text-[11px] font-bold text-rose-800 leading-snug">
                            この端末の除外一覧から {targetCount}件 を削除しますか？（元に戻せません）
                          </p>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={isRunningCleanup}
                              onClick={() => setIsConfirmingCleanup(false)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                            >
                              キャンセル
                            </button>
                            <button
                              type="button"
                              disabled={isRunningCleanup}
                              onClick={handleRunExcludedCleanup}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                            >
                              {isRunningCleanup && <Loader2 className="w-3 h-3 animate-spin" />}
                              <span>削除を実行</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 自動クリーンアップ設定 */}
                    <div className="pt-2 border-t border-rose-200/70 space-y-1.5">
                      <label className="block text-[11px] font-bold text-slate-700">
                        自動クリーンアップ（この端末に保存）
                      </label>
                      <select
                        value={prefsDraftAutoCleanupDays}
                        onChange={(e) =>
                          setPrefsDraftAutoCleanupDays(
                            Number(e.target.value) as ExcludedMailAutoCleanupDays
                          )
                        }
                        className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-400"
                      >
                        <option value={0}>OFF（手動クリーンアップのみ・初期値）</option>
                        <option value={7}>7日以上前の除外メールを自動で整理</option>
                        <option value={30}>30日以上前の除外メールを自動で整理</option>
                        <option value={90}>90日以上前の除外メールを自動で整理</option>
                      </select>
                      <p className="text-[11px] text-rose-900/75 leading-relaxed">
                        ※ 端末（ブラウザ）の「除外」一覧からのみ削除します。メールサーバー上の原本や受信箱のメールは一切削除されず、整理済みメールは次回同期でも再表示されません。
                      </p>
                    </div>
                  </div>
                );
              })()}

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-1.5">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-emerald-900">
                  <input
                    type="checkbox"
                    checked={prefsDraftAutoBcc}
                    onChange={(e) => setPrefsDraftAutoBcc(e.target.checked)}
                    className="rounded text-emerald-600"
                  />
                  <span>送信時に「自分宛て自動BCC」を初期状態で ON にする</span>
                </label>
                <p className="text-[11px] text-emerald-800 leading-relaxed pl-6">
                  POP3環境ではサーバーに送信済みフォルダがないため、ONにしておくとPCのメールソフトや別端末のTERAPOにも送信控えが届きます（送信ごとに個別切替も可能です）。
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block font-bold text-slate-700">メール署名（任意）</label>
                <textarea
                  rows={5}
                  value={prefsDraftSignature}
                  onChange={(e) => setPrefsDraftSignature(e.target.value)}
                  placeholder={`例:\n株式会社〇〇 営業部\n${currentUser.name}\nTEL: 000-000-0000`}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-sans text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <p className="text-[11px] text-slate-400">
                  設定した署名は新規作成・返信・転送時に自動挿入されます（この端末に保存）。
                </p>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsPrefsModalOpen(false)}
                  className="px-4 py-2 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 cursor-pointer"
                >
                  設定を保存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 自動除外ルールモーダル（全社・拠点・個人 / 個人設定優先） */}
      <MailExcludeRulesModal
        isOpen={isExcludeRulesModalOpen}
        onClose={() => {
          setIsExcludeRulesModalOpen(false);
          setExcludeRuleInitialDraft(null);
        }}
        personalRules={personalExcludeRules}
        orgRules={orgExcludeRules}
        disabledOrgRuleIds={disabledOrgRuleIds}
        isLocalFallback={isExcludeRulesLocalFallback}
        inboxMails={visibleMails}
        initialDraft={excludeRuleInitialDraft}
        onCreatePersonalRule={handleCreatePersonalExcludeRule}
        onUpdatePersonalRule={handleUpdatePersonalExcludeRule}
        onDeletePersonalRule={handleDeletePersonalExcludeRule}
        onToggleOrgRuleOverride={handleToggleOrgRuleOverride}
        onApplyAllRulesToExisting={handleApplyAllExcludeRulesToExisting}
      />

      {/* 自動重要メールルールモーダル（個人専用・除外ルールより優先・★自動付与） */}
      <MailImportantRulesModal
        isOpen={isImportantRulesModalOpen}
        onClose={() => {
          setIsImportantRulesModalOpen(false);
          setImportantRuleInitialDraft(null);
        }}
        rules={personalImportantRules}
        allMails={mails}
        initialDraft={importantRuleInitialDraft}
        isImportantPushEnabled={
          autoCheckPrefs.intervalMinutes === 5 && autoCheckPrefs.pushOnImportantMail
        }
        onOpenMailPrefs={() => {
          setIsImportantRulesModalOpen(false);
          setImportantRuleInitialDraft(null);
          openPrefsModal();
        }}
        onCreateRule={handleCreateImportantRule}
        onUpdateRule={handleUpdateImportantRule}
        onDeleteRule={handleDeleteImportantRule}
        onApplyAllRulesToExisting={handleApplyAllImportantRulesToExisting}
      />

      {/* メール一覧クイックメニュー（行の「⋮」ボタン / PC右クリック共通） */}
      {mailActionMenu && (() => {
        const targetMail = mailActionMenu.mail;
        const fromList = normalizeMailAddressList(targetMail.from, targetMail.fromText);
        const primaryAddr = fromList[0]?.address?.trim() || '';
        const atIdx = primaryAddr.lastIndexOf('@');
        const domain = atIdx >= 0 ? primaryAddr.slice(atIdx + 1) : '';
        const senderDisplay = extractSenderDisplay(targetMail);
        const sameSenderInboxCount = primaryAddr
          ? visibleMails.filter((m) =>
              normalizeMailAddressList(m.from, m.fromText).some(
                (a) => a.address.toLowerCase() === primaryAddr.toLowerCase()
              )
            ).length
          : 0;

        return (
          <>
            <div
              className="fixed inset-0 z-50"
              onClick={closeMailActionMenu}
              onContextMenu={(e) => {
                e.preventDefault();
                closeMailActionMenu();
              }}
            />
            <div
              role="menu"
              style={{ left: mailActionMenu.x, top: mailActionMenu.y }}
              className="fixed z-[55] w-[268px] rounded-2xl bg-white border border-slate-200 shadow-2xl py-1.5 text-xs overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 対象メール情報 */}
              <div className="px-3 py-2 border-b border-slate-100 bg-slate-50/80">
                <p className="text-[11px] font-bold text-slate-800 truncate">{senderDisplay}</p>
                {primaryAddr && primaryAddr !== senderDisplay && (
                  <p className="text-[10px] text-slate-500 truncate">{primaryAddr}</p>
                )}
                <p className="text-[10px] text-slate-400 truncate mt-0.5">
                  {targetMail.subject || '(件名なし)'}
                </p>
              </div>

              {/* 自動除外セクション */}
              <div className="py-1">
                <div className="px-3 py-1 text-[10px] font-bold text-slate-400">自動除外ルール</div>
                {primaryAddr && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={quickExcludingUidl === targetMail.uidl}
                    onClick={() => {
                      closeMailActionMenu();
                      handleQuickAutoExcludeSender(targetMail);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-rose-50 text-slate-800 hover:text-rose-700 flex items-start gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Filter className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold leading-snug">この差出人をすぐ自動除外</div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">
                        {primaryAddr}
                        {sameSenderInboxCount > 0 ? `（受信箱 ${sameSenderInboxCount}件も除外）` : ''}
                      </div>
                    </div>
                  </button>
                )}
                {domain && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMailActionMenu();
                      openExcludeRuleFromMail(targetMail, 'fromDomain');
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate font-medium">@{domain} を自動除外…</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMailActionMenu();
                    openExcludeRuleFromMail(targetMail, primaryAddr ? 'fromAddress' : 'subject');
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-medium">条件を指定して自動除外…</span>
                </button>
              </div>

              {/* 自動重要セクション */}
              <div className="py-1 border-t border-slate-100">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMailActionMenu();
                    openImportantRuleFromMail(targetMail);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-amber-50 text-amber-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500 shrink-0" />
                  <span className="font-semibold">この差出人を自動重要（★）に登録…</span>
                </button>
              </div>

              {/* 単体操作セクション */}
              <div className="py-1 border-t border-slate-100">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMailActionMenu();
                    handleToggleRead(targetMail);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  {targetMail.isRead ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>未読に戻す</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>既読にする</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMailActionMenu();
                    handleToggleStar(targetMail);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <Star
                    className={`w-3.5 h-3.5 shrink-0 ${
                      targetMail.isStarred ? 'fill-amber-400 text-amber-500' : 'text-slate-400'
                    }`}
                  />
                  <span>{targetMail.isStarred ? 'スターを解除' : 'スターを付ける'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMailActionMenu();
                    handleToggleExclude(targetMail);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  {targetMail.isHiddenLocally ? (
                    <>
                      <ArchiveRestore className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      <span>除外を解除して受信箱へ戻す</span>
                    </>
                  ) : (
                    <>
                      <Archive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>このメールだけ除外へ移動</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </>
        );
      })()}
    </div>
  );
};
