import { User, Memo, WorkflowApplication, BoardTopic, CalendarEvent, ChatRoom, DailyReport, SafetyConfirmationEvent, SafetyConfirmationResponse, OfficeMaster } from '../types';
import { ProjectCard } from '../types/project';
import { API_BASE_URL } from '../config/api';
import { isEventVisibleToUser } from './eventVisibility';
import { isUserCurrentApprover } from './workflowHelpers';
import { doesUserMatchOffice, doesUserMatchDivision } from './masterResolver';
import { isTopicTargetedToUser } from './boardHelpers';
import { formatChatMessagePreview } from '../components/chat/chatQuoteUtils';

export interface ProjectSummaryCommentPreview {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export type ProjectNotificationCard = Partial<ProjectCard> & {
  id: string;
  projectId: string;
  title: string;
  projectTitle?: string;
  projectType?: string;
  checklistTotal?: number;
  checklistDone?: number;
  commentCount?: number;
  latestOtherComment?: ProjectSummaryCommentPreview | null;
};

export interface ProjectMySummary {
  myPendingCount: number;
  overdueCount: number;
  dueSoonCount: number;
  tasks: ProjectNotificationCard[];
}

export interface NotificationItem {
  id: string;
  type: 'memo' | 'workflow' | 'board' | 'event' | 'chat' | 'report' | 'safety' | 'project';
  title: string;
  description: string;
  createdAt: string;
  tab: 'memo' | 'workflow' | 'board' | 'calendar' | 'chat' | 'daily_report' | 'mypage' | 'safety_confirmation' | 'projects';
  originalData?: any;
  isRead?: boolean; // true: 確認済み (履歴・グレイアウト), false: 未確認 (通常表示)
}

// -------------------------------------------------------------
// イベント・トピック・チャット・メモ・日報の既読キャッシュ管理（サーバー同期確定待機＋LocalStorageハイブリッド保持）
// -------------------------------------------------------------

// 指定ユーザーごとのインメモリ既読状態キャッシュ
const memoryReadEventIds: Record<string, string[]> = {};
const memoryReadTopicIds: Record<string, string[]> = {};
const memoryReadMemoIds: Record<string, string[]> = {};
const memoryReadWorkflowIds: Record<string, string[]> = {};
const memoryReadReportIds: Record<string, string[]> = {};
const memoryReadProjectIds: Record<string, string[]> = {};
const memoryReadChatTimestamps: Record<string, Record<string, string>> = {};
const memoryRespondedSafetyEventIds: Record<string, string[]> = {};

// サーバーからの初回既読ステータス取得完了フラグ（確定前の未読バッジ点滅・誤POST防止用）
const syncedUserReadStatuses: Record<string, boolean> = {};
const hydratedLocalUsers: Record<string, boolean> = {};

function hydrateLocalReadStatuses(userId?: string) {
  if (!userId || hydratedLocalUsers[userId]) return;
  hydratedLocalUsers[userId] = true;
  try {
    const raw = localStorage.getItem(`teranago_read_statuses_${userId}`);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    if (Array.isArray(parsed.event)) memoryReadEventIds[userId] = parsed.event;
    if (Array.isArray(parsed.topic)) memoryReadTopicIds[userId] = parsed.topic;
    if (Array.isArray(parsed.memo)) memoryReadMemoIds[userId] = parsed.memo;
    if (Array.isArray(parsed.workflow)) memoryReadWorkflowIds[userId] = parsed.workflow;
    if (Array.isArray(parsed.report)) memoryReadReportIds[userId] = parsed.report;
    if (Array.isArray(parsed.project)) memoryReadProjectIds[userId] = parsed.project;
  } catch (_) {}
}

function persistLocalReadStatuses(userId?: string) {
  if (!userId) return;
  try {
    localStorage.setItem(
      `teranago_read_statuses_${userId}`,
      JSON.stringify({
        event: memoryReadEventIds[userId] || [],
        topic: memoryReadTopicIds[userId] || [],
        memo: memoryReadMemoIds[userId] || [],
        workflow: memoryReadWorkflowIds[userId] || [],
        report: memoryReadReportIds[userId] || [],
        project: memoryReadProjectIds[userId] || [],
      })
    );
  } catch (_) {}
}

/** 指定ユーザーの既読ステータスがサーバーと初回同期完了しているか返す */
export function isUserReadStatusSynced(userId?: string): boolean {
  if (!userId) return false;
  return Boolean(syncedUserReadStatuses[userId]);
}

/** サーバーへ既読状態を送信（非同期） */
async function saveReadStatusToServer(userId: string, targetType: 'event' | 'topic' | 'memo' | 'workflow' | 'chat' | 'report' | 'project', targetId: string) {
  if (!userId || !targetType || !targetId) return;
  try {
    await fetch(`${API_BASE_URL}/read-statuses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, targetType, targetId, isRead: true }),
    });
  } catch (err) {
    console.warn('Failed to sync read status to server:', err);
  }
}

/** サーバーから既読状態を取得してインメモリキャッシュを同期 */
export async function syncUserReadStatusesFromServer(userId: string) {
  if (!userId) return;
  hydrateLocalReadStatuses(userId);
  try {
    const res = await fetch(`${API_BASE_URL}/read-statuses/${encodeURIComponent(userId)}`);
    if (!res.ok) return;
    const data: {
      event?: string[];
      topic?: string[];
      memo?: string[];
      workflow?: string[];
      chat?: string[];
      report?: string[];
      project?: string[];
      chatTimestamps?: Record<string, string>;
    } = await res.json();
    if (!data) return;

    // サーバーから取得したデータとローカル既読キャッシュをマージして同期
    if (Array.isArray(data.event)) {
      memoryReadEventIds[userId] = Array.from(new Set([...(memoryReadEventIds[userId] || []), ...data.event.map(String)]));
    }
    if (Array.isArray(data.topic)) {
      memoryReadTopicIds[userId] = Array.from(new Set([...(memoryReadTopicIds[userId] || []), ...data.topic.map(String)]));
    }
    if (Array.isArray(data.memo)) {
      memoryReadMemoIds[userId] = Array.from(new Set([...(memoryReadMemoIds[userId] || []), ...data.memo.map(String)]));
    }
    if (Array.isArray(data.workflow)) {
      memoryReadWorkflowIds[userId] = Array.from(new Set([...(memoryReadWorkflowIds[userId] || []), ...data.workflow.map(String)]));
    }
    if (Array.isArray(data.report)) {
      memoryReadReportIds[userId] = Array.from(new Set([...(memoryReadReportIds[userId] || []), ...data.report.map(String)]));
    }
    if (Array.isArray(data.project)) {
      memoryReadProjectIds[userId] = Array.from(new Set([...(memoryReadProjectIds[userId] || []), ...data.project.map(String)]));
    }
    persistLocalReadStatuses(userId);
    
    // チャットの既読タイムスタンプを復元・同期
    const currentTimestamps: Record<string, string> = { ...getReadChatTimestamps(userId) };

    // サーバーから渡された正確な chatTimestamps ({ [roomId]: ISOString }) を統合
    if (data.chatTimestamps && typeof data.chatTimestamps === 'object') {
      Object.entries(data.chatTimestamps).forEach(([roomId, ts]) => {
        if (ts && typeof ts === 'string') {
          // ローカルとサーバーでより新しい方を保持
          if (!currentTimestamps[roomId] || new Date(ts).getTime() > new Date(currentTimestamps[roomId]).getTime()) {
            currentTimestamps[roomId] = ts;
          }
        }
      });
    } else if (Array.isArray(data.chat)) {
      // サーバーがルームID配列のみを返した場合 (旧形式互換)
      // 未来日時は絶対に設定せず、ローカルに無ければ現在時刻を基準とする
      data.chat.forEach((roomId) => {
        if (!currentTimestamps[roomId]) {
          currentTimestamps[roomId] = new Date().toISOString();
        }
      });
    }

    // 過去のバグ等で未来の時刻（+1年など）が保存されている場合は現在時刻に自動補正
    const nowMs = Date.now();
    Object.keys(currentTimestamps).forEach((roomId) => {
      const ts = new Date(currentTimestamps[roomId]).getTime();
      if (ts > nowMs + 60000) {
        currentTimestamps[roomId] = new Date().toISOString();
      }
    });

    memoryReadChatTimestamps[userId] = currentTimestamps;
    try {
      localStorage.setItem(`chat_read_timestamps_${userId}`, JSON.stringify(currentTimestamps));
    } catch (_) {}
  } catch (err) {
    console.warn('Failed to fetch read statuses from server:', err);
  } finally {
    syncedUserReadStatuses[userId] = true;
    // カスタムイベントを発火してReact側に確定通知
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
}

/** 1. イベント既読 */
export function getReadEventIds(userId?: string): string[] {
  if (!userId) return [];
  hydrateLocalReadStatuses(userId);
  return memoryReadEventIds[userId] || [];
}

export function markEventAsRead(userId?: string, eventId?: string) {
  if (!userId || !eventId) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadEventIds[userId]) {
    memoryReadEventIds[userId] = [];
  }
  if (!memoryReadEventIds[userId].includes(eventId)) {
    memoryReadEventIds[userId].push(eventId);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  saveReadStatusToServer(userId, 'event', eventId);
}

export function markAllEventsAsRead(userId?: string, eventIds?: string[]) {
  if (!userId || !eventIds || !eventIds.length) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadEventIds[userId]) {
    memoryReadEventIds[userId] = [];
  }
  const nextSet = new Set([...memoryReadEventIds[userId], ...eventIds]);
  memoryReadEventIds[userId] = Array.from(nextSet);
  persistLocalReadStatuses(userId);
  window.dispatchEvent(new CustomEvent('notifications_updated'));
  eventIds.forEach((id) => saveReadStatusToServer(userId, 'event', id));
}

/** 2. 掲示板トピック既読 */
export function getReadTopicIds(userId?: string): string[] {
  if (!userId) return [];
  hydrateLocalReadStatuses(userId);
  return memoryReadTopicIds[userId] || [];
}

export function markTopicAsRead(userId?: string, topicId?: string) {
  if (!userId || !topicId) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadTopicIds[userId]) {
    memoryReadTopicIds[userId] = [];
  }
  if (!memoryReadTopicIds[userId].includes(topicId)) {
    memoryReadTopicIds[userId].push(topicId);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  saveReadStatusToServer(userId, 'topic', topicId);
}

/** 3. チャットルーム既読 (閲覧タイムスタンプ管理) */
export function getReadChatTimestamps(userId?: string): Record<string, string> {
  if (!userId) return {};
  if (!memoryReadChatTimestamps[userId]) {
    try {
      const stored = localStorage.getItem(`chat_read_timestamps_${userId}`);
      if (stored) {
        memoryReadChatTimestamps[userId] = JSON.parse(stored);
      } else {
        memoryReadChatTimestamps[userId] = {};
      }
    } catch (_) {
      memoryReadChatTimestamps[userId] = {};
    }
  }

  // 過去のバグ等による未来日時の自動補正
  const timestamps = memoryReadChatTimestamps[userId] || {};
  const nowMs = Date.now();
  let hasFuture = false;
  Object.keys(timestamps).forEach((roomId) => {
    if (new Date(timestamps[roomId]).getTime() > nowMs + 60000) {
      timestamps[roomId] = new Date().toISOString();
      hasFuture = true;
    }
  });
  if (hasFuture) {
    try {
      localStorage.setItem(`chat_read_timestamps_${userId}`, JSON.stringify(timestamps));
    } catch (_) {}
  }

  return memoryReadChatTimestamps[userId] || {};
}

export function markChatRoomAsRead(userId?: string, roomId?: string) {
  if (!userId || !roomId) return;
  if (!memoryReadChatTimestamps[userId]) {
    memoryReadChatTimestamps[userId] = {};
  }
  const now = new Date().toISOString();
  memoryReadChatTimestamps[userId][roomId] = now;
  try {
    localStorage.setItem(`chat_read_timestamps_${userId}`, JSON.stringify(memoryReadChatTimestamps[userId]));
  } catch (_) {}
  window.dispatchEvent(new CustomEvent('notifications_updated'));
  saveReadStatusToServer(userId, 'chat', roomId);
}

/** 4. 伝言メモ既読 */
export function getReadMemoIds(userId?: string): string[] {
  if (!userId) return [];
  hydrateLocalReadStatuses(userId);
  return memoryReadMemoIds[userId] || [];
}

export function markMemoAsRead(userId?: string, memoId?: string) {
  if (!userId || !memoId) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadMemoIds[userId]) {
    memoryReadMemoIds[userId] = [];
  }
  if (!memoryReadMemoIds[userId].includes(memoId)) {
    memoryReadMemoIds[userId].push(memoId);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  saveReadStatusToServer(userId, 'memo', memoId);
}

export function markMemoAsUnread(userId?: string, memoId?: string) {
  if (!userId || !memoId) return;
  hydrateLocalReadStatuses(userId);
  if (memoryReadMemoIds[userId]) {
    memoryReadMemoIds[userId] = memoryReadMemoIds[userId].filter((id) => id !== memoId);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  try {
    fetch(`${API_BASE_URL}/read-statuses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, targetType: 'memo', targetId: memoId, isRead: false }),
    });
  } catch (err) {
    console.error('Failed to sync unread status to server:', err);
  }
}

/** 5. ワークフロー既読 */
export function getReadWorkflowIds(userId?: string): string[] {
  if (!userId) return [];
  hydrateLocalReadStatuses(userId);
  return memoryReadWorkflowIds[userId] || [];
}

export function markWorkflowAsRead(userId?: string, workflowId?: string) {
  if (!userId || !workflowId) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadWorkflowIds[userId]) {
    memoryReadWorkflowIds[userId] = [];
  }
  if (!memoryReadWorkflowIds[userId].includes(workflowId)) {
    memoryReadWorkflowIds[userId].push(workflowId);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  saveReadStatusToServer(userId, 'workflow', workflowId);
}

export function markAllWorkflowsAsRead(userId?: string, workflowIds?: string[]) {
  if (!userId || !workflowIds || !workflowIds.length) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadWorkflowIds[userId]) {
    memoryReadWorkflowIds[userId] = [];
  }
  const nextSet = new Set([...memoryReadWorkflowIds[userId], ...workflowIds]);
  memoryReadWorkflowIds[userId] = Array.from(nextSet);
  persistLocalReadStatuses(userId);
  window.dispatchEvent(new CustomEvent('notifications_updated'));
  workflowIds.forEach((id) => saveReadStatusToServer(userId, 'workflow', id));
}

/** 6. 週報・日報既読 */
export function getReadReportIds(userId?: string): string[] {
  if (!userId) return [];
  hydrateLocalReadStatuses(userId);
  return memoryReadReportIds[userId] || [];
}

export function markReportAsRead(userId?: string, reportId?: string) {
  if (!userId || !reportId) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadReportIds[userId]) {
    memoryReadReportIds[userId] = [];
  }
  if (!memoryReadReportIds[userId].includes(reportId)) {
    memoryReadReportIds[userId].push(reportId);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  saveReadStatusToServer(userId, 'report', reportId);
}

export function markAllReportsAsRead(userId?: string, reportIds?: string[]) {
  if (!userId || !reportIds || !reportIds.length) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadReportIds[userId]) {
    memoryReadReportIds[userId] = [];
  }
  const nextSet = new Set([...memoryReadReportIds[userId], ...reportIds]);
  memoryReadReportIds[userId] = Array.from(nextSet);
  persistLocalReadStatuses(userId);
  window.dispatchEvent(new CustomEvent('notifications_updated'));
  reportIds.forEach((id) => saveReadStatusToServer(userId, 'report', id));
}

/** 7. 安否確認 回答済み・確認済みキャッシュ管理 */
export function getRespondedSafetyEventIds(userId?: string): string[] {
  if (!userId) return [];
  if (!memoryRespondedSafetyEventIds[userId]) {
    try {
      const stored = localStorage.getItem(`safety_responded_${userId}`);
      if (stored) {
        memoryRespondedSafetyEventIds[userId] = JSON.parse(stored);
      } else {
        memoryRespondedSafetyEventIds[userId] = [];
      }
    } catch (_) {
      memoryRespondedSafetyEventIds[userId] = [];
    }
  }
  return memoryRespondedSafetyEventIds[userId] || [];
}

export function markSafetyEventAsResponded(userId?: string, eventId?: string) {
  if (!userId || !eventId) return;
  const uid = String(userId);
  const eid = String(eventId);
  if (!memoryRespondedSafetyEventIds[uid]) {
    memoryRespondedSafetyEventIds[uid] = [];
  }
  if (!memoryRespondedSafetyEventIds[uid].includes(eid)) {
    memoryRespondedSafetyEventIds[uid].push(eid);
    try {
      localStorage.setItem(`safety_responded_${uid}`, JSON.stringify(memoryRespondedSafetyEventIds[uid]));
    } catch (_) {}
    window.dispatchEvent(new CustomEvent('notifications_updated'));
    window.dispatchEvent(new CustomEvent('safety_updated'));
  }
}

export function markSafetyEventAsRead(userId?: string, eventId?: string) {
  markSafetyEventAsResponded(userId, eventId);
}

/** 8. プロジェクト・タスク既読 */
export function getReadProjectIds(userId?: string): string[] {
  if (!userId) return [];
  hydrateLocalReadStatuses(userId);
  return memoryReadProjectIds[userId] || [];
}

export function markProjectCardAsRead(userId?: string, readKey?: string) {
  if (!userId || !readKey) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadProjectIds[userId]) {
    memoryReadProjectIds[userId] = [];
  }
  const keyStr = String(readKey);
  if (!memoryReadProjectIds[userId].includes(keyStr)) {
    memoryReadProjectIds[userId].push(keyStr);
    persistLocalReadStatuses(userId);
    window.dispatchEvent(new CustomEvent('notifications_updated'));
  }
  saveReadStatusToServer(userId, 'project', keyStr);
}

export function markAllProjectCardsAsRead(userId?: string, readKeys?: string[]) {
  if (!userId || !readKeys || !readKeys.length) return;
  hydrateLocalReadStatuses(userId);
  if (!memoryReadProjectIds[userId]) {
    memoryReadProjectIds[userId] = [];
  }
  const normalized = readKeys.map(String).filter(Boolean);
  const nextSet = new Set([...memoryReadProjectIds[userId], ...normalized]);
  memoryReadProjectIds[userId] = Array.from(nextSet);
  persistLocalReadStatuses(userId);
  window.dispatchEvent(new CustomEvent('notifications_updated'));
  normalized.forEach((key) => saveReadStatusToServer(userId, 'project', key));
}

// -------------------------------------------------------------
// 個別コンテンツの未読/未確認判定関数 (統一ルール)
// -------------------------------------------------------------

/** 1. イベントの未確認判定 */
export function isEventUnread(e: CalendarEvent, user: User, readEventIds: string[] = getReadEventIds(user?.id)): boolean {
  if (!user || !e) return false;

  // 1. 作成者（登録者）が自分自身の場合は未読・通知対象外（自分が登録した予定）
  const checkUserMatch = (creatorVal: any) => {
    if (!creatorVal) return false;
    if (typeof creatorVal === 'object') {
      if (creatorVal.id && (creatorVal.id === user.id || String(creatorVal.id) === String(user.id))) return true;
      if (creatorVal._id && (creatorVal._id === user.id || String(creatorVal._id) === String(user.id))) return true;
      if (creatorVal.name && creatorVal.name === user.name) return true;
      if (creatorVal.loginId && user.loginId && creatorVal.loginId === user.loginId) return true;
    } else if (typeof creatorVal === 'string') {
      if (creatorVal === user.id || creatorVal === String(user.id) || creatorVal === user.name || (user.loginId && creatorVal === user.loginId)) return true;
    }
    return false;
  };

  if (checkUserMatch(e.createdBy)) return false;
  if (checkUserMatch((e as any).createdByUser)) return false;
  if (checkUserMatch((e as any).author)) return false;
  if (checkUserMatch((e as any).creator)) return false;
  if (checkUserMatch((e as any).user)) return false;

  const rawCreatorId = (e as any).createdById || (e as any).userId || (e as any).authorId || (e as any).creatorId;
  if (rawCreatorId && (rawCreatorId === user.id || String(rawCreatorId) === String(user.id))) {
    return false;
  }

  const attendees = e.attendees || [];
  const isAttendee = attendees.some((a) => a?.id === user.id || a?.name === user.name || (user.loginId && a?.loginId === user.loginId));

  // 2. 自分が参加者に含まれていない場合は通知対象外
  if (!isAttendee) {
    return false;
  }

  // 3. 参加者が自分1名だけの場合（個人用務、自分用の予定など）は通知対象外
  if (attendees.length === 1 && isAttendee) {
    return false;
  }

  // 4. 個人用務(personal)で自分が参加者の予定は通知対象外
  if (e.type === 'personal') {
    return false;
  }

  // 5. Google同期予定は未読通知対象外
  if (e.isGoogleSynced) {
    return false;
  }

  // 6. Server-side viewers check (サーバー側で閲覧済み)
  if ((e as any).viewers && Array.isArray((e as any).viewers)) {
    const isViewedOnServer = (e as any).viewers.some((v: any) => 
      v?.userId === user.id || v?.user?.id === user.id || v?.id === user.id || v === user.id || (v?.user?.name && v?.user?.name === user.name)
    );
    if (isViewedOnServer) return false;
  }

  // 7. 既読IDチェック（実ID、親ID、インスタンス展開IDのプレフィックスすべて照合）
  if (readEventIds.includes(e.id)) return false;
  if (e.recurrenceParentId && readEventIds.includes(e.recurrenceParentId)) return false;
  if (e.id && e.id.includes('_')) {
    const parentId = e.id.split('_')[0];
    if (readEventIds.includes(parentId)) return false;
  }
  if (e.id && e.id.startsWith('e-ovr-')) {
    const parts = e.id.split('-');
    if (parts.length >= 3) {
      const extractedParentId = parts.slice(2, parts.length - 1).join('-');
      if (extractedParentId && readEventIds.includes(extractedParentId)) return false;
    }
  }

  return true;
}

/** 2. 掲示板トピックの未読判定 */
export function isTopicUnread(t: BoardTopic, user: User, readTopicIds: string[] = getReadTopicIds(user?.id)): boolean {
  if (!user || !t) return false;

  // 自分で作成したトピックは未読通知不要
  if (t.author && (t.author.id === user.id || t.author.name === user.name)) {
    return false;
  }

  // Server-side viewers check
  if (t.viewers && Array.isArray(t.viewers)) {
    const isViewedOnServer = t.viewers.some((v: any) => 
      v?.user?.id === user.id || v?.userId === user.id || v?.id === user.id || v === user.id || (v?.user?.name && v?.user?.name === user.name)
    );
    if (isViewedOnServer) return false;
  }

  if (readTopicIds.includes(t.id)) return false;

  if (!isTopicTargetedToUser(t, user)) return false;

  return true;
}

/** 3. 伝言メモの未対応(処理前)判定 */
export function isMemoUnhandled(m: Memo, user: User): boolean {
  if (!user || !m) return false;

  // recipientStatuses が存在する場合（最も正確な宛先リスト）
  if (m.recipientStatuses && m.recipientStatuses.length > 0) {
    const userStatus = m.recipientStatuses.find(
      (st) => String(st.userId) === String(user.id) || (st.userName && st.userName === user.name)
    );
    if (userStatus) {
      // ユーザー自身の個別対応ステータスを最優先
      return !userStatus.isHandled && userStatus.status !== 'handled';
    }
    // 宛先リストに含まれていない第3者または作成者自身は未対応判定の対象外
    // ただし、toUsers / toUser に含まれている場合はフォールバック
    const isExplicitTo =
      (m.toUsers && m.toUsers.some((u) => String(u?.id) === String(user.id) || u?.name === user.name)) ||
      (m.toUser && (String(m.toUser.id) === String(user.id) || m.toUser.name === user.name));
    if (!isExplicitTo) {
      return false;
    }
  }

  // 全体ステータスが対応済み(handled)なら未対応ではない
  if (m.status === 'handled') return false;

  // 作成者自身で宛先でない場合は対象外
  if (
    (m.createdByUser?.id === user.id || m.senderId === user.id) &&
    (!m.toUsers || !m.toUsers.some((u) => String(u?.id) === String(user.id) || u?.name === user.name))
  ) {
    return false;
  }

  // フォールバック: 自分宛て判定 (toUsers / toUser / targetOffices / targetDivisions)
  const hasExplicitToUsers = (m.toUsers && m.toUsers.length > 0) || !!m.toUser;
  if (hasExplicitToUsers) {
    const isExplicitMatch =
      (m.toUsers && m.toUsers.some((u) => String(u?.id) === String(user.id) || u?.name === user.name || (u?.loginId && user.loginId && u.loginId === user.loginId))) ||
      (m.toUser && (String(m.toUser.id) === String(user.id) || m.toUser.name === user.name || (m.toUser.loginId && user.loginId && m.toUser.loginId === user.loginId)));
    return !!isExplicitMatch;
  }

  // 宛先個別指定がない全体・拠点向け伝言の場合のみ拠点・部署で判定（マスターID・表記ゆれ対応）
  const isToUser =
    (m.targetOffices && m.targetOffices.some((off) => doesUserMatchOffice(user, off))) ||
    (m.targetDivisions && m.targetDivisions.some((div) => doesUserMatchDivision(user, div)));

  return !!isToUser;
}

/** 4. 伝言メモの未読(ベルマーク通知対象)判定 */
export function isMemoUnread(m: Memo, user: User, readMemoIds: string[] = getReadMemoIds(user?.id)): boolean {
  if (!user || !m) return false;

  // 未対応でないものは通知対象外
  if (!isMemoUnhandled(m, user)) return false;

  // 閲覧済み・既読であれば通知対象外
  if (m.status === 'read') return false;
  if (readMemoIds.includes(m.id)) return false;

  if (m.recipientStatuses && m.recipientStatuses.length > 0) {
    const userStatus = m.recipientStatuses.find((st) => st.userId === user.id);
    if (userStatus && (userStatus.isViewed || userStatus.status === 'read')) {
      return false;
    }
  }

  return true;
}

/** 伝言メモの閲覧・アクセス権限判定（自分に関係のある伝言メモか） */
export function isMemoVisibleToUser(m: Memo, user: User): boolean {
  if (!user || !m) return false;

  // 1. 自分が受領・宛先（個人）に含まれるか
  const isToUser =
    (m.toUsers && m.toUsers.some((u) => String(u?.id) === String(user.id) || u?.name === user.name || (u?.loginId && user.loginId && u.loginId === user.loginId))) ||
    (m.toUser && (String(m.toUser.id) === String(user.id) || m.toUser.name === user.name || (m.toUser.loginId && user.loginId && m.toUser.loginId === user.loginId))) ||
    (m.recipientStatuses && m.recipientStatuses.some((st) => String(st.userId) === String(user.id) || (st.userName && st.userName === user.name)));

  if (isToUser) return true;

  // 2. 自分が作成者（受付・登録者）か
  const isCreator =
    (m.createdByUser && (String(m.createdByUser.id) === String(user.id) || m.createdByUser.name === user.name)) ||
    (m.senderId && String(m.senderId) === String(user.id)) ||
    (Boolean((m as any).createdById) && String((m as any).createdById) === String(user.id));

  if (isCreator) return true;

  // 3. 宛先個人が未指定で、自分の所属拠点・部署が対象に含まれているか（マスターID・厳密区別対応）
  const hasNoSpecificToUser = (!m.toUsers || m.toUsers.length === 0) && !m.toUser;
  if (hasNoSpecificToUser) {
    const matchOffice =
      m.targetOffices &&
      m.targetOffices.some((off) => doesUserMatchOffice(user, off));

    const matchDivision =
      m.targetDivisions &&
      m.targetDivisions.some((div) => doesUserMatchDivision(user, div));

    if (matchOffice || matchDivision) return true;
  }

  return false;
}

/** 5. ワークフロー承認依頼の未承認(処理前)判定 */
export function isWorkflowPending(
  app: WorkflowApplication,
  user: User,
  allUsers: User[] = [],
  offices: OfficeMaster[] = []
): boolean {
  if (!user || !app) return false;
  if (app.status !== 'pending') return false;
  return isUserCurrentApprover(app, user, allUsers, offices);
}

/** 6. ワークフロー承認依頼の未読(ベルマーク通知対象)判定 */
export function isWorkflowUnread(
  app: WorkflowApplication,
  user: User,
  readWorkflowIds: string[] = getReadWorkflowIds(user?.id)
): boolean {
  if (!user || !app) return false;
  // 要承認の申請であること
  if (!isWorkflowPending(app, user)) return false;
  // 既にベルマーク通知を確認済み（既読）であれば未読通知対象外
  if (readWorkflowIds.includes(app.id)) return false;

  return true;
}

/** 7. チャットメッセージの未読判定 */
export function isChatUnread(
  room: ChatRoom,
  user: User,
  readChatTimestamps: Record<string, string> = getReadChatTimestamps(user?.id)
): boolean {
  if (!user || !room) return false;

  // 参加者チェック (IDの型違い string/number にも安全に対応)
  const isParticipant = room.participants?.some(
    (p) => String(p?.id) === String(user.id) || p?.name === user.name
  );
  if (!isParticipant) return false;

  // メッセージがない場合は未読対象外
  if (!room.messages || room.messages.length === 0) return false;

  const lastMsg = room.messages[room.messages.length - 1];
  if (!lastMsg) return false;

  // 最後のメッセージが自分の送信である場合は未読にしない
  if (String(lastMsg.sender?.id) === String(user.id)) return false;

  // メッセージ単位の既読チェック: 最後のメッセージの viewers に自分が入っている場合は既読
  if (
    Array.isArray(lastMsg.viewers) &&
    lastMsg.viewers.some((v: any) => String(v?.user?.id || v?.userId || v?.id || '') === String(user.id))
  ) {
    return false;
  }

  // Check server-side readStatus on room
  const serverReadTime =
    (room as any).readStatus?.[user.id] ||
    (room as any).readStatus?.[String(user.id)] ||
    (room as any).lastReadTimestamps?.[user.id] ||
    (room as any).lastReadTimestamps?.[String(user.id)];
  const localReadTime = readChatTimestamps[room.id] || readChatTimestamps[String(room.id)];

  const lastReadTime = serverReadTime || localReadTime;
  if (!lastReadTime) return true;

  const msgTime = new Date(lastMsg.createdAt || room.lastUpdated || 0).getTime();
  const readTime = new Date(lastReadTime).getTime();
  return msgTime > readTime;
}

/** チャットルームごとの未読メッセージ数を計算 */
export function getChatRoomUnreadCount(
  room: ChatRoom,
  user: User,
  readChatTimestamps: Record<string, string> = getReadChatTimestamps(user?.id)
): number {
  if (!user || !room || !room.messages || room.messages.length === 0) return 0;
  const isParticipant = room.participants?.some(
    (p) => String(p?.id) === String(user.id) || p?.name === user.name
  );
  if (!isParticipant) return 0;

  const serverReadTime =
    (room as any).readStatus?.[user.id] ||
    (room as any).readStatus?.[String(user.id)] ||
    (room as any).lastReadTimestamps?.[user.id] ||
    (room as any).lastReadTimestamps?.[String(user.id)];
  const localReadTime = readChatTimestamps[room.id] || readChatTimestamps[String(room.id)];
  const lastReadTime = serverReadTime || localReadTime;
  const readTs = lastReadTime ? new Date(lastReadTime).getTime() : 0;

  return room.messages.filter((m) => {
    if (!m) return false;
    // 自分のメッセージは未読カウントしない
    if (String(m.sender?.id) === String(user.id)) return false;
    // すでに既読閲覧者に入っているか
    if (
      Array.isArray(m.viewers) &&
      m.viewers.some((v: any) => String(v?.user?.id || v?.userId) === String(user.id))
    ) {
      return false;
    }
    // 既読タイムスタンプより新しいか
    if (readTs > 0) {
      const msgTs = new Date(m.createdAt || 0).getTime();
      return msgTs > readTs;
    }
    return true;
  }).length;
}

/** 8. 週報・日報の未読/未確認判定 */
export function isReportUnread(
  report: DailyReport,
  user: User,
  readReportIds: string[] = getReadReportIds(user?.id)
): boolean {
  if (!user || !report) return false;
  if (readReportIds.includes(report.id)) return false;

  const isAuthor = report.author?.id === user.id;
  const isSupervisor = report.supervisorId === user.id || report.supervisor?.id === user.id;

  // 上長宛て: 部下が提出した未確認の週報・日報
  if (isSupervisor && !isAuthor && report.status === 'submitted') {
    return true;
  }

  // 作成者宛て: 上長が確認・フィードバック済みにした週報・日報
  if (isAuthor && report.status === 'reviewed' && report.reviewedAt) {
    return true;
  }

  return false;
}

/** 7. 安否確認の未回答・未確認判定 */
export function isSafetyEventUnread(
  event: SafetyConfirmationEvent,
  user: User,
  safetyResponses: SafetyConfirmationResponse[] = [],
  userRespondedSafetyEventIds: string[] = getRespondedSafetyEventIds(user?.id)
): boolean {
  if (!user || !event || event.status !== 'active') return false;

  // 1. 回答済み・確認済みローカルキャッシュ
  const eid = String(event.id);
  if (userRespondedSafetyEventIds && userRespondedSafetyEventIds.some((id) => String(id) === eid)) {
    return false;
  }

  // 2. 対象拠点・部署チェック
  const userOffice = user.office || '';
  const userDivision = user.division || (user as any).department || '';
  const targetScope = (event as any).targetScope || 'all';
  const targetOffices = (event as any).targetOffices || [];
  const targetDivisions = (event as any).targetDivisions || [];
  const targetOffice = (event as any).targetOffice;
  const targetDivision = (event as any).targetDivision;

  if (targetScope === 'offices' && targetOffices.length > 0) {
    if (!targetOffices.includes(userOffice)) return false;
  } else if (targetScope === 'divisions' && targetDivisions.length > 0) {
    if (!targetDivisions.includes(userDivision)) return false;
  } else {
    if (targetOffice && targetOffice !== '全社' && targetOffice !== userOffice) return false;
    if (targetDivision && targetDivision !== '全部署' && targetDivision !== userDivision) return false;
  }

  // 3. サーバー回答一覧に自分が含まれているか
  const curUserId = String(user.id || '').trim();
  const curUserName = user.name ? String(user.name).trim() : '';
  const curLoginId = (user as any).loginId ? String((user as any).loginId).trim() : '';

  const hasResponded = safetyResponses.some((r) => {
    const rEventId = String(r.eventId || (r as any).event_id || '').trim();
    if (rEventId !== eid) return false;

    const rUserId = String(r.userId || (r as any).user_id || '').trim();
    const rUserName = r.userName ? String(r.userName).trim() : '';
    const rLoginId = (r as any).userLoginId ? String((r as any).userLoginId).trim() : '';

    if (curUserId && rUserId && curUserId === rUserId) return true;
    if (curUserName && rUserName && curUserName === rUserName) return true;
    if (curLoginId && rLoginId && curLoginId === rLoginId) return true;

    return false;
  });

  return !hasResponded;
}

// -------------------------------------------------------------
// 統一通知アイテム一覧取得関数（未確認＋確認済み履歴）
// -------------------------------------------------------------
export function getAllNotifications({
  user,
  memos = [],
  applications = [],
  topics = [],
  events = [],
  chatRooms = [],
  reports = [],
  safetyEvents = [],
  safetyResponses = [],
  projectTasks = [],
  userRespondedSafetyEventIds = getRespondedSafetyEventIds(user?.id),
  readEventIds = getReadEventIds(user?.id),
  readTopicIds = getReadTopicIds(user?.id),
  readChatTimestamps = getReadChatTimestamps(user?.id),
  readMemoIds = getReadMemoIds(user?.id),
  readWorkflowIds = getReadWorkflowIds(user?.id),
  readReportIds = getReadReportIds(user?.id),
  readProjectIds = getReadProjectIds(user?.id),
  maxReadHistory = 80,
}: {
  user: User;
  memos?: Memo[];
  applications?: WorkflowApplication[];
  topics?: BoardTopic[];
  events?: CalendarEvent[];
  chatRooms?: ChatRoom[];
  reports?: DailyReport[];
  safetyEvents?: SafetyConfirmationEvent[];
  safetyResponses?: SafetyConfirmationResponse[];
  projectTasks?: ProjectNotificationCard[];
  userRespondedSafetyEventIds?: string[];
  readEventIds?: string[];
  readTopicIds?: string[];
  readChatTimestamps?: Record<string, string>;
  readMemoIds?: string[];
  readWorkflowIds?: string[];
  readReportIds?: string[];
  readProjectIds?: string[];
  maxReadHistory?: number;
}): NotificationItem[] {
  if (!user) return [];
  // サーバーからの既読データ取得が完了するまでは未読数を確定させず待機（一瞬だけ未読数字がついて消える現象を防止）
  if (!isUserReadStatusSynced(user.id)) return [];

  const unreadList: NotificationItem[] = [];
  const readList: NotificationItem[] = [];

  // 1. Memos (伝言メモ)
  memos.forEach((m) => {
    // 宛先（recipientStatuses / toUsers / toUser）が明示されている場合は、本人が宛先に含まれている場合のみ通知対象とする
    // （他人が他人に宛てた伝言メモが、拠点・部署の一致だけで通知履歴に混ざらないようにする）
    const hasExplicitRecipients =
      (m.recipientStatuses && m.recipientStatuses.length > 0) ||
      (m.toUsers && m.toUsers.length > 0) ||
      !!m.toUser;

    const isDirectRecipient =
      (m.recipientStatuses && m.recipientStatuses.some((st) => String(st.userId) === String(user.id) || (st.userName && st.userName === user.name))) ||
      (m.toUsers && m.toUsers.some((u) => String(u?.id) === String(user.id) || u?.name === user.name || (u?.loginId && user.loginId && u.loginId === user.loginId))) ||
      (m.toUser && (String(m.toUser.id) === String(user.id) || m.toUser.name === user.name || (m.toUser.loginId && user.loginId && m.toUser.loginId === user.loginId)));

    let isToUser = false;
    if (hasExplicitRecipients) {
      isToUser = !!isDirectRecipient;
    } else {
      // 宛先個別指定がない全体・拠点向け伝言の場合のみ拠点・部署で判定
      isToUser = Boolean(
        (m.targetOffices && m.targetOffices.some((off) => doesUserMatchOffice(user, off))) ||
        (m.targetDivisions && m.targetDivisions.some((div) => doesUserMatchDivision(user, div)))
      );
    }

    if (!isToUser) return;
    // 作成者自身で宛先に自分が含まれていない場合は除外
    if ((m.createdByUser?.id === user.id || m.senderId === user.id) && !isDirectRecipient) {
      return;
    }

    const unread = isMemoUnread(m, user, readMemoIds);
    const reqMap: Record<string, string> = {
      phone_called: '電話あり',
      has_message: '伝言あり',
      call_again: '再度電話',
      please_call_back: '折り返し要',
    };
    const reqText = reqMap[m.requirementType] || m.requirementText || '伝言';
    const isHandled = m.status === 'handled' || (m.recipientStatuses && m.recipientStatuses.some(st => st.userId === user.id && st.isHandled));

    const item: NotificationItem = {
      id: `memo_${m.id}`,
      type: 'memo',
      title: `【伝言メモ】${m.fromCompany ? m.fromCompany + ' ' : ''}${m.fromName}様 (${reqText})`,
      description: m.content || (isHandled ? '対応完了' : !unread ? '確認済み' : '未対応の伝言メモが届いています。'),
      createdAt: m.createdAt,
      tab: 'memo',
      originalData: m,
      isRead: !unread,
    };

    if (unread) {
      unreadList.push(item);
    } else {
      readList.push(item);
    }
  });

  // 2. Workflows (申請・ワークフロー)
  applications.forEach((app) => {
    const curStep = app.stepsConfig && app.stepsConfig[(app.currentStepIndex || 1) - 1];
    const isApprover =
      String(app.approver?.id || '') === String(user.id) ||
      app.approver?.name === user.name ||
      String(curStep?.specificUserId || '') === String(user.id) ||
      String(curStep?.manualApproverId || '') === String(user.id) ||
      String(curStep?.resolvedApproverId || '') === String(user.id) ||
      (Array.isArray(curStep?.orApproverUserIds) && curStep.orApproverUserIds.some((id) => String(id) === String(user.id))) ||
      (Array.isArray(curStep?.orApprovers) &&
        curStep.orApprovers.some((o) => o.approverType === 'specific_user' && String(o.specificUserId || '') === String(user.id)));
    const isApplicant = app.applicant?.id === user.id || app.applicant?.name === user.name;

    if (isApprover) {
      const unread = isWorkflowUnread(app, user, readWorkflowIds);
      const isApproved = app.status === 'approved';
      const isRejected = app.status === 'rejected';
      const item: NotificationItem = {
        id: `wf_${app.id}`,
        type: 'workflow',
        title: unread ? `【承認依頼】${app.title || '申請'}` : isApproved ? `【承認済】${app.title || '申請'}` : isRejected ? `【却下済】${app.title || '申請'}` : `【確認済】${app.title || '申請'}`,
        description: `申請者: ${app.applicant?.name || '不明'} - ${app.description || ''}`,
        createdAt: app.createdAt,
        tab: 'workflow',
        originalData: app,
        isRead: !unread,
      };
      if (unread) unreadList.push(item);
      else readList.push(item);
    } else if (isApplicant && (app.status === 'approved' || app.status === 'rejected')) {
      const unread = !readWorkflowIds.includes(app.id);
      const isApproved = app.status === 'approved';
      const item: NotificationItem = {
        id: `wf_res_${app.id}`,
        type: 'workflow',
        title: isApproved ? `【申請承認】${app.title || '申請'}` : `【申請却下】${app.title || '申請'}`,
        description: `申請「${app.title || ''}」が${isApproved ? '承認' : '却下'}されました。`,
        createdAt: (app as any).updatedAt || app.createdAt,
        tab: 'workflow',
        originalData: app,
        isRead: !unread,
      };
      if (unread) unreadList.push(item);
      else readList.push(item);
    }
  });

  // 3. Board Topics (掲示板)
  topics.forEach((t) => {
    // 自分で作成したトピックは除外
    if (t.author && (t.author.id === user.id || t.author.name === user.name)) {
      return;
    }
    if (!isTopicTargetedToUser(t, user)) return;

    const unread = isTopicUnread(t, user, readTopicIds);
    const item: NotificationItem = {
      id: `board_${t.id}`,
      type: 'board',
      title: `【掲示板】${t.title}`,
      description: `投稿者: ${t.author?.name || '不明'} - ${t.content?.slice(0, 50)}`,
      createdAt: t.createdAt,
      tab: 'board',
      originalData: t,
      isRead: !unread,
    };
    if (unread) unreadList.push(item);
    else readList.push(item);
  });

  // 4. Events (スケジュール)
  events.forEach((e) => {
    // 他人から隠す設定の非公開予定は、作成者または参加者以外には通知しない
    if (!isEventVisibleToUser(e, user)) return;

    const checkUserMatch = (creatorVal: any) => {
      if (!creatorVal) return false;
      if (typeof creatorVal === 'object') {
        if (creatorVal.id && (creatorVal.id === user.id || String(creatorVal.id) === String(user.id))) return true;
        if (creatorVal._id && (creatorVal._id === user.id || String(creatorVal._id) === String(user.id))) return true;
        if (creatorVal.name && creatorVal.name === user.name) return true;
        if (creatorVal.loginId && user.loginId && creatorVal.loginId === user.loginId) return true;
      } else if (typeof creatorVal === 'string') {
        if (creatorVal === user.id || creatorVal === String(user.id) || creatorVal === user.name || (user.loginId && creatorVal === user.loginId)) return true;
      }
      return false;
    };

    if (checkUserMatch(e.createdBy)) return;
    if (checkUserMatch((e as any).createdByUser)) return;
    if (checkUserMatch((e as any).author)) return;
    if (checkUserMatch((e as any).creator)) return;
    if (checkUserMatch((e as any).user)) return;

    const rawCreatorId = (e as any).createdById || (e as any).userId || (e as any).authorId || (e as any).creatorId;
    if (rawCreatorId && (rawCreatorId === user.id || String(rawCreatorId) === String(user.id))) {
      return;
    }

    const attendees = e.attendees || [];
    const isAttendee = attendees.some((a) => a?.id === user.id || a?.name === user.name || (user.loginId && a?.loginId === user.loginId));
    if (!isAttendee) return;
    if (attendees.length === 1 && isAttendee) return;
    if (e.type === 'personal') return;
    if (e.isGoogleSynced) return;

    const unread = isEventUnread(e, user, readEventIds);

    // 予定の通知タイムスタンプ:
    // 予定の開催日時(e.start)が未来の場合、その未来日時を createdAt に使用すると
    // 「通知一覧の最上部に未来の予定が永続的に居座る」現象が発生するため、
    // 登録日時(e.createdAt / registeredAt)を優先し、未来日時は現在時刻以下に補正する
    const rawCreatedAt = (e as any).createdAt || (e as any).created_at || (e as any).draftSavedAt || (e as any).registeredAt;
    let effectiveNotificationTime = rawCreatedAt || e.start;
    if (!effectiveNotificationTime || new Date(effectiveNotificationTime).getTime() > Date.now()) {
      // 1. IDから作成タイムスタンプ（ミリ秒）を抽出 (e.g. e-poll-1730171234567-xxxx)
      const match = String(e.id).match(/e(?:-poll)?-(\d{12,13})/);
      if (match) {
        const ts = Number(match[1]);
        if (!isNaN(ts) && ts <= Date.now()) {
          effectiveNotificationTime = new Date(ts).toISOString();
        }
      }
      if (!effectiveNotificationTime || new Date(effectiveNotificationTime).getTime() > Date.now()) {
        effectiveNotificationTime = (rawCreatedAt && new Date(rawCreatedAt).getTime() <= Date.now())
          ? rawCreatedAt
          : ((e as any).updatedAt && new Date((e as any).updatedAt).getTime() <= Date.now() ? (e as any).updatedAt : new Date().toISOString());
      }
    }

    const item: NotificationItem = {
      id: `evt_${e.id}`,
      type: 'event',
      title: `【予定】${e.title}`,
      description: `日時: ${new Date(e.start).toLocaleString('ja-JP', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })} ${e.location ? `(${e.location})` : ''}`,
      createdAt: effectiveNotificationTime,
      tab: 'calendar',
      originalData: e,
      isRead: !unread,
    };
    if (unread) unreadList.push(item);
    else readList.push(item);
  });

  // 5. Chat Rooms (チャット)
  chatRooms.forEach((room) => {
    const isParticipant = room.participants?.some(
      (p) => String(p?.id) === String(user.id) || p?.name === user.name
    );
    if (!isParticipant) return;
    if (!room.messages || room.messages.length === 0) return;

    const unread = isChatUnread(room, user, readChatTimestamps);
    const lastMsg = room.messages[room.messages.length - 1];
    const previewText = formatChatMessagePreview(lastMsg, {
      includeQuoteIndicator: true,
      emptyFallback: 'メッセージを送信しました',
    });
    const item: NotificationItem = {
      id: `chat_${room.id}`,
      type: 'chat',
      title: `【チャット】${room.name || lastMsg.sender?.name || 'メッセージ'}`,
      description: `${lastMsg.sender?.name || '送信者'}: ${previewText}`,
      createdAt: lastMsg.createdAt || room.lastUpdated,
      tab: 'chat',
      originalData: room,
      isRead: !unread,
    };
    if (unread) unreadList.push(item);
    else readList.push(item);
  });

  // 6. Reports (週報・保守日報)
  reports.forEach((rep) => {
    const isAuthor = rep.author?.id === user.id;
    const isSupervisor = rep.supervisorId === user.id || rep.supervisor?.id === user.id;
    const typeLabel = rep.reportType === 'maintenance_daily' || (rep as any).reportType === 'maintenance' ? '保守日報' : '週報';

    if (isSupervisor && !isAuthor) {
      const unread = isReportUnread(rep, user, readReportIds);
      const item: NotificationItem = {
        id: `rep_${rep.id}`,
        type: 'report',
        title: `【${typeLabel}${unread ? '提出' : '確認済'}】${rep.author?.name || '部下'}様より提出`,
        description: `${rep.weekLabel || rep.date || ''} の報告内容です。`,
        createdAt: rep.submittedAt || rep.createdAt || new Date().toISOString(),
        tab: 'daily_report',
        originalData: rep,
        isRead: !unread,
      };
      if (unread) unreadList.push(item);
      else readList.push(item);
    } else if (isAuthor && rep.status === 'reviewed' && rep.reviewedAt) {
      const unread = !readReportIds.includes(rep.id);
      const item: NotificationItem = {
        id: `rep_rev_${rep.id}`,
        type: 'report',
        title: `【${typeLabel}確認済】上長が提出内容を確認しました`,
        description: rep.feedbackComment ? `コメント: ${rep.feedbackComment}` : '確認が完了しました。',
        createdAt: rep.reviewedAt || new Date().toISOString(),
        tab: 'daily_report',
        originalData: rep,
        isRead: !unread,
      };
      if (unread) unreadList.push(item);
      else readList.push(item);
    }
  });

  // 7. Safety Confirmation (安否確認)
  safetyEvents.forEach((sev) => {
    const userOffice = user.office || '';
    const userDivision = user.division || (user as any).department || '';
    const targetScope = (sev as any).targetScope || 'all';
    const targetOffices = (sev as any).targetOffices || [];
    const targetDivisions = (sev as any).targetDivisions || [];
    const targetOffice = (sev as any).targetOffice;
    const targetDivision = (sev as any).targetDivision;

    let inScope = true;
    if (targetScope === 'offices' && targetOffices.length > 0) {
      if (!targetOffices.includes(userOffice)) inScope = false;
    } else if (targetScope === 'divisions' && targetDivisions.length > 0) {
      if (!targetDivisions.includes(userDivision)) inScope = false;
    } else {
      if (targetOffice && targetOffice !== '全社' && targetOffice !== userOffice) inScope = false;
      if (targetDivision && targetDivision !== '全部署' && targetDivision !== userDivision) inScope = false;
    }
    if (!inScope) return;

    const unread = isSafetyEventUnread(sev, user, safetyResponses, userRespondedSafetyEventIds);
    const item: NotificationItem = {
      id: `safety_${sev.id}`,
      type: 'safety',
      title: unread ? `【緊急安否確認】${sev.title || '安否状況の回答をお願いします'}` : `【安否確認済】${sev.title || '回答完了'}`,
      description: sev.message || (unread ? '至急、安全状況・出社可否をご回答ください。' : '安否状況の確認が完了しています。'),
      createdAt: sev.createdAt || new Date().toISOString(),
      tab: 'safety_confirmation',
      originalData: sev,
      isRead: !unread,
    };
    if (unread) unreadList.push(item);
    else readList.push(item);
  });

  // 8. Project Tasks & Comments (プロジェクト・タスク割り当て／新着コメント)
  const myUserIdStr = String(user.id || '');
  projectTasks.forEach((card) => {
    if (!card || card.isArchived) return;
    const isAssignedToMe = Array.isArray(card.assigneeIds) && card.assigneeIds.map(String).includes(myUserIdStr);
    const isCreatedByMe = card.createdBy ? String(card.createdBy) === myUserIdStr : false;
    const isUpdatedByOther = Boolean(card.updatedBy) && String(card.updatedBy) !== myUserIdStr;
    const boardLabel = card.projectTitle ? `${card.projectTitle}｜` : '';

    // 8-1. 他者から担当に割り振られたタスク（自分が作成して自分だけで管理する個人タスクは除外）
    if (isAssignedToMe && (!isCreatedByMe || isUpdatedByOther)) {
      const assignReadKey = String(card.id);
      const unread = !card.isCompleted && !readProjectIds.includes(assignReadKey);
      const actorPrefix = card.createdByName && !isCreatedByMe ? `${card.createdByName}さんから割り当て` : '担当タスクに割り当て';
      const dueSuffix = card.dueDate ? `（期限: ${card.dueDate}）` : '';
      const item: NotificationItem = {
        id: `proj_${card.id}`,
        type: 'project',
        title: `【プロジェクト】${boardLabel}${card.title}`,
        description: `${actorPrefix}${dueSuffix}`,
        createdAt: card.updatedAt || card.createdAt || new Date().toISOString(),
        tab: 'projects',
        originalData: {
          ...card,
          notificationKind: 'assign',
          readKey: assignReadKey,
        },
        isRead: !unread,
      };
      if (unread) unreadList.push(item);
      else readList.push(item);
    }

    // 8-2. 担当または作成タスクへの他者からの最新コメント（軽量サマリー latestOtherComment と従来 comments 配列の両対応）
    if (isAssignedToMe || isCreatedByMe) {
      let latestComment: { id: string; authorId?: string; authorName?: string; content?: string; createdAt?: string } | null = null;
      if (card.latestOtherComment && String(card.latestOtherComment.authorId || '') !== myUserIdStr) {
        latestComment = card.latestOtherComment;
      } else if (Array.isArray(card.comments) && card.comments.length > 0) {
        const otherComments = card.comments.filter((c) => c && String(c.authorId || '') !== myUserIdStr);
        if (otherComments.length > 0) {
          latestComment = otherComments[otherComments.length - 1];
        }
      }
      if (latestComment && latestComment.id) {
        const commentReadKey = `cmt_${card.id}_${latestComment.id}`;
        const unread = !readProjectIds.includes(commentReadKey);
        const snippet = (latestComment.content || '').trim().slice(0, 60) || 'ファイルが添付されました';
        const item: NotificationItem = {
          id: `proj_cmt_${card.id}_${latestComment.id}`,
          type: 'project',
          title: `【プロジェクトコメント】${boardLabel}${card.title}`,
          description: `${latestComment.authorName || 'メンバー'}: ${snippet}`,
          createdAt: latestComment.createdAt || card.updatedAt || card.createdAt || new Date().toISOString(),
          tab: 'projects',
          originalData: {
            ...card,
            notificationKind: 'comment',
            commentId: latestComment.id,
            readKey: commentReadKey,
          },
          isRead: !unread,
        };
        if (unread) unreadList.push(item);
        else readList.push(item);
      }
    }
  });

  // 未読は最新順
  unreadList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  // 既読履歴も最新順にして上限数で切り詰め
  readList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const cappedReadList = readList.slice(0, maxReadHistory);

  // 未確認が上、確認済み履歴が下に並ぶ構成
  return [...unreadList, ...cappedReadList];
}

// -------------------------------------------------------------
// 統一未読通知アイテム一覧取得関数（後方互換用: 未読のみ返却）
// -------------------------------------------------------------
export function getUnreadNotifications(
  params: Parameters<typeof getAllNotifications>[0]
): NotificationItem[] {
  return getAllNotifications(params).filter((n) => !n.isRead);
}
