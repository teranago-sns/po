import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Mail,
  Server,
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Search,
  KeyRound,
  Eye,
  EyeOff,
  Play,
  X,
  Lock,
  Users,
  Info,
  Loader2,
} from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { DivisionMaster, OfficeMaster, PositionMaster, User } from '../../types';
import {
  AdminMemberMailAccount,
  MailReceiveProtocol,
  MailServerProfile,
  MailServerProfileDraft,
} from '../../types/personalMail';
import { getUserDivisionName, getUserOfficeName } from '../../utils/masterResolver';
import { sortUsersByDivision } from '../../utils/userSort';
import { PersonalMailExcludeRulesAdmin } from './PersonalMailExcludeRulesAdmin';

interface PersonalMailAdminSettingsProps {
  allUsers: User[];
  offices: OfficeMaster[];
  divisions: DivisionMaster[];
  positions?: PositionMaster[];
}

const DEFAULT_SERVER_DRAFT: MailServerProfileDraft = {
  name: '',
  protocol: 'pop3',
  receiveHost: '',
  receivePort: 995,
  receiveSecure: true,
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  isDefault: false,
  isActive: true,
  notes: '',
};

function getDefaultPort(protocol: MailReceiveProtocol, secure: boolean): number {
  if (protocol === 'imap') return secure ? 993 : 143;
  return secure ? 995 : 110;
}

function formatJstDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const PersonalMailAdminSettings: React.FC<PersonalMailAdminSettingsProps> = ({
  allUsers,
  offices,
  divisions,
  positions = [],
}) => {
  const [servers, setServers] = useState<MailServerProfile[]>([]);
  const [accounts, setAccounts] = useState<AdminMemberMailAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [backendNotReady, setBackendNotReady] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // サーバー編集モーダル
  const [isServerModalOpen, setIsServerModalOpen] = useState(false);
  const [editingServerId, setEditingServerId] = useState<string | null>(null);
  const [serverDraft, setServerDraft] = useState<MailServerProfileDraft>(DEFAULT_SERVER_DRAFT);
  const [isSavingServer, setIsSavingServer] = useState(false);
  const [testingServerKey, setTestingServerKey] = useState<string | null>(null);
  const [serverTestResult, setServerTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // メンバー割り当て検索・フィルタ
  const [memberSearch, setMemberSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [officeFilter, setOfficeFilter] = useState<string>('all');

  // メンバーアカウント編集モーダル
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [accountServerId, setAccountServerId] = useState<string>('');
  const [accountMailUser, setAccountMailUser] = useState<string>('');
  const [accountDisplayEmail, setAccountDisplayEmail] = useState<string>('');
  const [accountPassword, setAccountPassword] = useState<string>('');
  const [showAccountPassword, setShowAccountPassword] = useState(false);
  const [accountEnabled, setAccountEnabled] = useState(true);
  const [isSavingAccount, setIsSavingAccount] = useState(false);
  const [testingUserId, setTestingUserId] = useState<string | null>(null);
  const [accountModalMessage, setAccountModalMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 削除確認用
  const [deletingServer, setDeletingServer] = useState<MailServerProfile | null>(null);
  const [deletingAccountUser, setDeletingAccountUser] = useState<User | null>(null);

  const loadAllData = useCallback(async () => {
    setIsLoading(true);
    setBackendNotReady(false);
    try {
      const [srvRes, accRes] = await Promise.all([
        fetch(`${API_BASE_URL}/personal-mail/admin/servers`),
        fetch(`${API_BASE_URL}/personal-mail/admin/accounts`),
      ]);

      if (srvRes.status === 404 || accRes.status === 404) {
        setBackendNotReady(true);
        setServers([]);
        setAccounts([]);
        return;
      }

      if (!srvRes.ok) {
        const err = await srvRes.json().catch(() => ({}));
        throw new Error(err.error || `サーバー設定の取得に失敗しました (${srvRes.status})`);
      }
      if (!accRes.ok) {
        const err = await accRes.json().catch(() => ({}));
        throw new Error(err.error || `アカウント一覧の取得に失敗しました (${accRes.status})`);
      }

      const srvData = await srvRes.json();
      const accData = await accRes.json();
      setServers(Array.isArray(srvData.servers) ? srvData.servers : []);
      setAccounts(Array.isArray(accData.accounts) ? accData.accounts : []);
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'メール連携設定の読み込みに失敗しました。',
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const accountsByUserId = useMemo(() => {
    const map = new Map<string, AdminMemberMailAccount>();
    for (const acc of accounts) {
      map.set(String(acc.userId), acc);
    }
    return map;
  }, [accounts]);

  const serversById = useMemo(() => {
    const map = new Map<string, MailServerProfile>();
    for (const srv of servers) {
      map.set(String(srv.id), srv);
    }
    return map;
  }, [servers]);

  const sortedUsers = useMemo(() => {
    return sortUsersByDivision(allUsers, divisions).filter(
      (u) => !(u as any).isRetired && !(u as any).retired
    );
  }, [allUsers, divisions]);

  const filteredUsers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return sortedUsers.filter((u) => {
      const acc = accountsByUserId.get(String(u.id));
      if (memberFilter === 'assigned' && !acc) return false;
      if (memberFilter === 'unassigned' && acc) return false;

      const officeName = getUserOfficeName(u, offices);
      if (officeFilter !== 'all' && officeName !== officeFilter) return false;

      if (!q) return true;
      const divName = getUserDivisionName(u, divisions);
      const haystack = [
        u.name,
        u.email,
        officeName,
        divName,
        acc?.mailUser,
        acc?.displayEmail,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [sortedUsers, accountsByUserId, memberFilter, officeFilter, memberSearch, offices, divisions]);

  const openAddServerModal = () => {
    setEditingServerId(null);
    setServerDraft({
      ...DEFAULT_SERVER_DRAFT,
      isDefault: servers.length === 0,
    });
    setServerTestResult(null);
    setIsServerModalOpen(true);
  };

  const openEditServerModal = (srv: MailServerProfile) => {
    setEditingServerId(srv.id);
    setServerDraft({
      name: srv.name || '',
      protocol: srv.protocol || 'pop3',
      receiveHost: srv.receiveHost || '',
      receivePort: srv.receivePort || getDefaultPort(srv.protocol || 'pop3', srv.receiveSecure !== false),
      receiveSecure: srv.receiveSecure !== false,
      smtpHost: srv.smtpHost || '',
      smtpPort: srv.smtpPort || 587,
      smtpSecure: Boolean(srv.smtpSecure),
      isDefault: Boolean(srv.isDefault),
      isActive: srv.isActive !== false,
      notes: srv.notes || '',
    });
    setServerTestResult(null);
    setIsServerModalOpen(true);
  };

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverDraft.name.trim() || !serverDraft.receiveHost.trim()) {
      setServerTestResult({ success: false, message: 'サーバー表示名と受信サーバーホストを入力してください。' });
      return;
    }

    setIsSavingServer(true);
    setServerTestResult(null);
    try {
      const payload = {
        name: serverDraft.name.trim(),
        protocol: serverDraft.protocol,
        receiveHost: serverDraft.receiveHost.trim(),
        receivePort: Number(serverDraft.receivePort) || getDefaultPort(serverDraft.protocol, serverDraft.receiveSecure),
        receiveSecure: Boolean(serverDraft.receiveSecure),
        smtpHost: serverDraft.smtpHost.trim() || undefined,
        smtpPort: serverDraft.smtpHost.trim() ? Number(serverDraft.smtpPort) || 587 : undefined,
        smtpSecure: serverDraft.smtpHost.trim() ? Boolean(serverDraft.smtpSecure) : undefined,
        isDefault: Boolean(serverDraft.isDefault),
        isActive: Boolean(serverDraft.isActive),
        notes: serverDraft.notes.trim() || undefined,
      };

      const url = editingServerId
        ? `${API_BASE_URL}/personal-mail/admin/servers/${encodeURIComponent(editingServerId)}`
        : `${API_BASE_URL}/personal-mail/admin/servers`;

      const res = await fetch(url, {
        method: editingServerId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `保存に失敗しました (${res.status})`);
      }

      setIsServerModalOpen(false);
      setStatusMessage({
        type: 'success',
        text: editingServerId ? 'メールサーバー設定を更新しました。' : 'メールサーバー設定を登録しました。',
      });
      await loadAllData();
    } catch (err: any) {
      setServerTestResult({ success: false, message: err?.message || '保存に失敗しました。' });
    } finally {
      setIsSavingServer(false);
    }
  };

  const handleTestServerConnection = async (serverId?: string) => {
    const key = serverId || 'draft';
    setTestingServerKey(key);
    if (!serverId) setServerTestResult(null);
    try {
      const url = serverId
        ? `${API_BASE_URL}/personal-mail/admin/servers/${encodeURIComponent(serverId)}/test`
        : `${API_BASE_URL}/personal-mail/admin/servers/test`;
      const body = serverId
        ? undefined
        : JSON.stringify({
            protocol: serverDraft.protocol,
            receiveHost: serverDraft.receiveHost.trim(),
            receivePort: Number(serverDraft.receivePort) || getDefaultPort(serverDraft.protocol, serverDraft.receiveSecure),
            receiveSecure: Boolean(serverDraft.receiveSecure),
            smtpHost: serverDraft.smtpHost.trim() || undefined,
            smtpPort: serverDraft.smtpHost.trim() ? Number(serverDraft.smtpPort) || 587 : undefined,
            smtpSecure: serverDraft.smtpHost.trim() ? Boolean(serverDraft.smtpSecure) : undefined,
          });
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        const msg = data.error || data.message || `接続テストに失敗しました (${res.status})`;
        if (serverId) {
          setStatusMessage({ type: 'error', text: msg });
        } else {
          setServerTestResult({ success: false, message: msg });
        }
        return;
      }
      const okMsg = data.message || `接続に成功しました${data.latencyMs ? ` (${data.latencyMs}ms)` : ''}`;
      if (serverId) {
        setStatusMessage({ type: 'success', text: okMsg });
      } else {
        setServerTestResult({ success: true, message: okMsg });
      }
    } catch (err: any) {
      const msg = err?.message || '接続テスト中に通信エラーが発生しました。';
      if (serverId) {
        setStatusMessage({ type: 'error', text: msg });
      } else {
        setServerTestResult({ success: false, message: msg });
      }
    } finally {
      setTestingServerKey(null);
    }
  };

  const handleConfirmDeleteServer = async () => {
    if (!deletingServer) return;
    try {
      const res = await fetch(
        `${API_BASE_URL}/personal-mail/admin/servers/${encodeURIComponent(deletingServer.id)}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `削除に失敗しました (${res.status})`);
      }
      setStatusMessage({ type: 'success', text: `サーバー「${deletingServer.name}」を削除しました。` });
      setDeletingServer(null);
      await loadAllData();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'サーバーの削除に失敗しました。' });
      setDeletingServer(null);
    }
  };

  const openEditAccountModal = (user: User) => {
    const existing = accountsByUserId.get(String(user.id));
    const defaultServer = servers.find((s) => s.isDefault && s.isActive) || servers.find((s) => s.isActive) || servers[0];
    setEditingUser(user);
    setAccountServerId(existing?.serverId || defaultServer?.id || '');
    setAccountMailUser(existing?.mailUser || user.email || '');
    setAccountDisplayEmail(existing?.displayEmail || user.email || '');
    setAccountPassword('');
    setShowAccountPassword(false);
    setAccountEnabled(existing ? existing.isEnabled : true);
    setAccountModalMessage(null);
  };

  const handleSaveMemberAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    const existing = accountsByUserId.get(String(editingUser.id));

    if (!accountServerId) {
      setAccountModalMessage({ type: 'error', text: '使用するメールサーバーを選択してください。' });
      return;
    }
    if (!accountMailUser.trim()) {
      setAccountModalMessage({ type: 'error', text: 'メールログインIDを入力してください。' });
      return;
    }
    if (!existing?.hasPassword && !accountPassword) {
      setAccountModalMessage({ type: 'error', text: '初回登録時はメールパスワードを入力してください。' });
      return;
    }

    setIsSavingAccount(true);
    setAccountModalMessage(null);
    try {
      const payload: Record<string, any> = {
        serverId: accountServerId,
        mailUser: accountMailUser.trim(),
        displayEmail: accountDisplayEmail.trim() || accountMailUser.trim(),
        isEnabled: accountEnabled,
      };
      if (accountPassword) {
        payload.mailPass = accountPassword;
      }

      const res = await fetch(
        `${API_BASE_URL}/personal-mail/admin/accounts/${encodeURIComponent(String(editingUser.id))}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `保存に失敗しました (${res.status})`);
      }

      setAccountPassword('');
      setAccountModalMessage({
        type: 'success',
        text: `${editingUser.name}さんのメールアカウントを保存しました。そのまま下のボタンで接続テストできます。`,
      });
      await loadAllData();
      window.dispatchEvent(new CustomEvent('personal_mail_config_updated'));
    } catch (err: any) {
      setAccountModalMessage({ type: 'error', text: err?.message || '保存に失敗しました。' });
    } finally {
      setIsSavingAccount(false);
    }
  };

  const handleTestMemberAccount = async (userId: string, showInModal = false) => {
    setTestingUserId(String(userId));
    if (showInModal) setAccountModalMessage(null);
    try {
      const res = await fetch(
        `${API_BASE_URL}/personal-mail/admin/accounts/${encodeURIComponent(String(userId))}/test`,
        { method: 'POST' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        const errMsg = data.error || data.message || `ログインテストに失敗しました (${res.status})`;
        if (showInModal) {
          setAccountModalMessage({ type: 'error', text: errMsg });
        } else {
          setStatusMessage({ type: 'error', text: errMsg });
        }
        await loadAllData();
        return;
      }
      const countText = typeof data.messageCount === 'number' ? `（サーバー上 ${data.messageCount}件）` : '';
      const okMsg = data.message || `メールサーバーへの認証に成功しました${countText}`;
      if (showInModal) {
        setAccountModalMessage({ type: 'success', text: okMsg });
      } else {
        setStatusMessage({ type: 'success', text: okMsg });
      }
      await loadAllData();
    } catch (err: any) {
      const errMsg = err?.message || '接続テスト中にエラーが発生しました。';
      if (showInModal) {
        setAccountModalMessage({ type: 'error', text: errMsg });
      } else {
        setStatusMessage({ type: 'error', text: errMsg });
      }
    } finally {
      setTestingUserId(null);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deletingAccountUser) return;
    try {
      const res = await fetch(
        `${API_BASE_URL}/personal-mail/admin/accounts/${encodeURIComponent(String(deletingAccountUser.id))}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `解除に失敗しました (${res.status})`);
      }
      setStatusMessage({
        type: 'success',
        text: `${deletingAccountUser.name}さんのメールアカウント割り当てを解除しました。`,
      });
      setDeletingAccountUser(null);
      await loadAllData();
      window.dispatchEvent(new CustomEvent('personal_mail_config_updated'));
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || '割り当て解除に失敗しました。' });
      setDeletingAccountUser(null);
    }
  };

  const assignedCount = accounts.filter((a) => a.isEnabled).length;
  const officeOptions = useMemo(() => {
    const names = new Set<string>();
    sortedUsers.forEach((u) => {
      const name = getUserOfficeName(u, offices);
      if (name) names.add(name);
    });
    return Array.from(names);
  }, [sortedUsers, offices]);

  return (
    <div className="space-y-6">
      {/* 概要・運用ポリシーカード */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Mail className="w-5 h-5 text-indigo-600" />
              個人メール連携設定（送受信サーバー・メンバー割り当て）
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              許可された会社メールサーバー（受信POP3/IMAP・送信SMTP）を登録し、各メンバーのID・パスワードを管理者側で事前設定します。
            </p>
          </div>
          <button
            type="button"
            onClick={loadAllData}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            最新状態を再読込
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900">
            <div className="font-bold flex items-center gap-1.5 mb-1">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              POP3 読み取り専用（DELE 禁止）
            </div>
            <p className="text-[11px] leading-relaxed text-emerald-800">
              PCメールソフトと併用しても競合しないよう、サーバー上のメールを削除するコマンドは一切送信しません。
            </p>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-indigo-900">
            <div className="font-bold flex items-center gap-1.5 mb-1">
              <Lock className="w-4 h-4 text-indigo-600 shrink-0" />
              サーバー無保存・端末ローカル保存
            </div>
            <p className="text-[11px] leading-relaxed text-indigo-800">
              メール本文・添付はNASに一切保存せず中継のみ行います。各メンバーのパスワードは暗号化保存され画面へ再表示されません。
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-amber-900">
            <div className="font-bold flex items-center gap-1.5 mb-1">
              <Users className="w-4 h-4 text-amber-600 shrink-0" />
              未割り当てメンバーはメニュー非表示
            </div>
            <p className="text-[11px] leading-relaxed text-amber-800">
              ここで有効なメールアカウントを割り当てたメンバーのサイドバーにのみ「メール」メニューが表示されます。
            </p>
          </div>
        </div>

        {backendNotReady && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900">
            <Info className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">バックエンドAPI（個人メール連携）がまだ反映されていません</div>
              <p className="leading-relaxed text-amber-800">
                NAS 側 API サーバーに <code className="px-1 py-0.5 bg-amber-100 rounded">/api/personal-mail/*</code> が反映されると、この画面からサーバー設定およびメンバー割り当てが利用できるようになります。
              </p>
            </div>
          </div>
        )}

        {statusMessage && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusMessage.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-sky-50 border-sky-200 text-sky-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="p-1 hover:bg-black/5 rounded-lg cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* セクション1: 許可メールサーバー設定 */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Server className="w-4 h-4 text-indigo-600" />
              許可メールサーバー設定（{servers.length}件）
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              複数のドメイン・メールサーバーを登録でき、メンバーごとに接続先を切り替えられます。
            </p>
          </div>
          <button
            type="button"
            onClick={openAddServerModal}
            disabled={backendNotReady}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl shadow-xs transition-colors cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            メールサーバーを追加
          </button>
        </div>

        {isLoading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
            読み込み中...
          </div>
        ) : servers.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            登録されているメールサーバーがありません。「メールサーバーを追加」から会社メールサーバーを登録してください。
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {servers.map((srv) => {
              const assignedUsersCount = accounts.filter((a) => String(a.serverId) === String(srv.id)).length;
              return (
                <div
                  key={srv.id}
                  className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    srv.isActive ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-75'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-sm text-slate-900 truncate">{srv.name}</span>
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                          {srv.protocol}（読み取り専用）
                        </span>
                        {srv.smtpHost ? (
                          <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-sky-50 text-sky-700 border border-sky-200">
                            SMTP送信可
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-slate-100 text-slate-500">
                            SMTP未設定
                          </span>
                        )}
                        {srv.isDefault && (
                          <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                            既定
                          </span>
                        )}
                        {!srv.isActive && (
                          <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-slate-200 text-slate-600">
                            停止中
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 text-xs text-slate-600 font-mono">
                        受信: {srv.receiveHost}:{srv.receivePort}{' '}
                        <span className="font-sans text-[11px] text-slate-500">
                          ({srv.receiveSecure ? 'SSL/TLS' : 'STARTTLS / 非SSL'})
                        </span>
                      </div>
                      {srv.smtpHost && (
                        <div className="mt-0.5 text-xs text-slate-600 font-mono">
                          送信(SMTP): {srv.smtpHost}:{srv.smtpPort || 587}{' '}
                          <span className="font-sans text-[11px] text-slate-500">
                            ({srv.smtpSecure ? 'SSL/TLS' : 'STARTTLS'}・POP同一ID/PW認証)
                          </span>
                        </div>
                      )}
                      {srv.notes && (
                        <p className="mt-1 text-[11px] text-slate-500">{srv.notes}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTestServerConnection(srv.id)}
                        disabled={testingServerKey === srv.id}
                        className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer"
                        title="サーバー疎通テスト"
                      >
                        {testingServerKey === srv.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Play className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditServerModal(srv)}
                        className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                        title="編集"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingServer(srv)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                        title="削除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                    <span>割当メンバー: <strong className="text-slate-700">{assignedUsersCount}名</strong></span>
                    <span>更新: {formatJstDateTime(srv.updatedAt || srv.createdAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* セクション2: メンバー別メールアカウント割り当て */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-600" />
              メンバー別メールアカウント割り当て（有効 {assignedCount}名 / 全 {sortedUsers.length}名）
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              各メンバーのメールID・パスワードを登録すると、本人は追加設定なしでTERAPOからメールを確認できます。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="氏名・メールアドレス検索"
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 w-48"
              />
            </div>
            <select
              value={officeFilter}
              onChange={(e) => setOfficeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">全拠点</option>
              {officeOptions.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
            <select
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value as any)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">すべて</option>
              <option value="assigned">割り当て済み</option>
              <option value="unassigned">未割り当て</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-bold">
                <th className="py-2.5 px-3 whitespace-nowrap">メンバー</th>
                <th className="py-2.5 px-3 whitespace-nowrap">接続先サーバー</th>
                <th className="py-2.5 px-3 whitespace-nowrap">ログインID / 表示メール</th>
                <th className="py-2.5 px-3 whitespace-nowrap">認証情報・状態</th>
                <th className="py-2.5 px-3 whitespace-nowrap">最終接続テスト</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.map((user) => {
                const acc = accountsByUserId.get(String(user.id));
                const srv = acc ? serversById.get(String(acc.serverId)) : undefined;
                const officeName = getUserOfficeName(user, offices);
                const divName = getUserDivisionName(user, divisions);
                const isTesting = testingUserId === String(user.id);

                return (
                  <tr key={user.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-800 whitespace-nowrap">{user.name}</div>
                      <div className="text-[11px] text-slate-500 whitespace-nowrap">
                        {[officeName, divName].filter(Boolean).join(' / ') || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {acc ? (
                        <div className="flex flex-col">
                          <span className="font-semibold text-slate-700">
                            {srv?.name || acc.serverName || '(削除済みサーバー)'}
                          </span>
                          <span className="text-[10px] text-slate-400 uppercase">
                            {srv?.protocol || acc.protocol || 'pop3'}
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">未割り当て</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {acc ? (
                        <div>
                          <div className="font-mono text-slate-800">{acc.mailUser}</div>
                          {acc.displayEmail && acc.displayEmail !== acc.mailUser && (
                            <div className="text-[11px] text-slate-400">{acc.displayEmail}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">{user.email || '—'}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {acc ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              acc.isEnabled
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            {acc.isEnabled ? 'メニュー表示' : '停止中'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              acc.hasPassword
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {acc.hasPassword ? 'PW設定済' : 'PW未設定'}
                          </span>
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 text-slate-500">
                          メニュー非表示
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {acc?.lastTestedAt ? (
                        <div className="max-w-[200px]">
                          <div
                            className={`text-[11px] font-bold ${
                              acc.lastTestStatus === 'success' ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {acc.lastTestStatus === 'success' ? '成功' : '失敗'} ({formatJstDateTime(acc.lastTestedAt)})
                          </div>
                          {acc.lastTestMessage && (
                            <div className="text-[10px] text-slate-500 truncate" title={acc.lastTestMessage}>
                              {acc.lastTestMessage}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">未テスト</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditAccountModal(user)}
                          disabled={backendNotReady || servers.length === 0}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 transition-colors cursor-pointer"
                        >
                          {acc ? '編集' : '割り当て'}
                        </button>
                        {acc && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleTestMemberAccount(String(user.id), false)}
                              disabled={isTesting}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer inline-flex items-center gap-1"
                              title="登録済みID/PWで接続テスト"
                            >
                              {isTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                              テスト
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingAccountUser(user)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="割り当て解除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    条件に一致するメンバーが見つかりません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* セクション3: 全社共通・拠点別 メール自動除外ルール管理 */}
      <PersonalMailExcludeRulesAdmin offices={offices} />

      {/* メールサーバー追加・編集モーダル */}
      {isServerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setIsServerModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Server className="w-4 h-4 text-indigo-600" />
                {editingServerId ? 'メールサーバー設定を編集' : 'メールサーバーを新規登録'}
              </h4>
              <button
                type="button"
                onClick={() => setIsServerModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveServer} className="p-5 space-y-4 overflow-y-auto text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">サーバー表示名 *</label>
                <input
                  type="text"
                  required
                  value={serverDraft.name}
                  onChange={(e) => setServerDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="例: 会社メール（POP3）"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">受信プロトコル *</label>
                  <select
                    value={serverDraft.protocol}
                    onChange={(e) => {
                      const nextProtocol = e.target.value as MailReceiveProtocol;
                      setServerDraft((prev) => ({
                        ...prev,
                        protocol: nextProtocol,
                        receivePort: getDefaultPort(nextProtocol, prev.receiveSecure),
                      }));
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="pop3">POP3（推奨・読み取り専用）</option>
                    <option value="imap">IMAP（読み取り専用）</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">受信暗号化</label>
                  <label className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-xl cursor-pointer bg-slate-50">
                    <input
                      type="checkbox"
                      checked={serverDraft.receiveSecure}
                      onChange={(e) => {
                        const nextSecure = e.target.checked;
                        setServerDraft((prev) => ({
                          ...prev,
                          receiveSecure: nextSecure,
                          receivePort: getDefaultPort(prev.protocol, nextSecure),
                        }));
                      }}
                      className="rounded text-indigo-600"
                    />
                    <span className="font-semibold text-slate-700">SSL/TLS を使用</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">受信サーバーホスト *</label>
                  <input
                    type="text"
                    required
                    value={serverDraft.receiveHost}
                    onChange={(e) => setServerDraft((prev) => ({ ...prev, receiveHost: e.target.value }))}
                    placeholder="例: pop.example.co.jp"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">ポート *</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={serverDraft.receivePort}
                    onChange={(e) => setServerDraft((prev) => ({ ...prev, receivePort: Number(e.target.value) }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="text-[11px] font-bold text-slate-700">
                  送信サーバー設定（SMTP・TERAPOからのメール送信に利用／POP3と同一ID・PWで認証）
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label className="block font-medium text-slate-600 mb-1">SMTP ホスト</label>
                    <input
                      type="text"
                      value={serverDraft.smtpHost}
                      onChange={(e) => setServerDraft((prev) => ({ ...prev, smtpHost: e.target.value }))}
                      placeholder="例: smtp.example.co.jp"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">SMTP ポート</label>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={serverDraft.smtpPort}
                      onChange={(e) => setServerDraft((prev) => ({ ...prev, smtpPort: Number(e.target.value) }))}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={serverDraft.smtpSecure}
                    onChange={(e) =>
                      setServerDraft((prev) => ({
                        ...prev,
                        smtpSecure: e.target.checked,
                        smtpPort: e.target.checked ? 465 : 587,
                      }))
                    }
                    className="rounded text-indigo-600"
                  />
                  <span>SMTP SSL/TLS（465番など）を使用</span>
                </label>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">管理メモ（任意）</label>
                <input
                  type="text"
                  value={serverDraft.notes}
                  onChange={(e) => setServerDraft((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="例: 本社ドメイン用・サーバー残量節約のためPOP3運用"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={serverDraft.isDefault}
                    onChange={(e) => setServerDraft((prev) => ({ ...prev, isDefault: e.target.checked }))}
                    className="rounded text-indigo-600"
                  />
                  既定サーバーにする
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={serverDraft.isActive}
                    onChange={(e) => setServerDraft((prev) => ({ ...prev, isActive: e.target.checked }))}
                    className="rounded text-indigo-600"
                  />
                  有効にする
                </label>
              </div>

              {serverTestResult && (
                <div
                  className={`rounded-xl border px-3 py-2.5 text-xs flex items-start gap-2 ${
                    serverTestResult.success
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {serverTestResult.success ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{serverTestResult.message}</span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleTestServerConnection()}
                  disabled={testingServerKey === 'draft' || !serverDraft.receiveHost.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {testingServerKey === 'draft' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  疎通テスト
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsServerModalOpen(false)}
                    className="px-4 py-2 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingServer}
                    className="px-4 py-2 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {isSavingServer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    保存する
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* メンバーメールアカウント設定モーダル */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setEditingUser(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-indigo-600" />
                  メールアカウント設定：{editingUser.name}
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  パスワードはサーバー側で暗号化保存され、登録後は画面に表示されません。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMemberAccount} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">接続メールサーバー *</label>
                <select
                  required
                  value={accountServerId}
                  onChange={(e) => setAccountServerId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">選択してください</option>
                  {servers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.protocol.toUpperCase()} / {s.receiveHost}:{s.receivePort})
                      {!s.isActive ? ' [停止中]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">メールログインID（アカウント名）*</label>
                <input
                  type="text"
                  required
                  value={accountMailUser}
                  onChange={(e) => setAccountMailUser(e.target.value)}
                  placeholder="例: yamada@example.co.jp"
                  autoComplete="off"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">表示用メールアドレス（任意）</label>
                <input
                  type="email"
                  value={accountDisplayEmail}
                  onChange={(e) => setAccountDisplayEmail(e.target.value)}
                  placeholder="空欄の場合はログインIDを表示"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  メールパスワード {accountsByUserId.get(String(editingUser.id))?.hasPassword ? '（変更する場合のみ入力）' : '*'}
                </label>
                <div className="relative">
                  <input
                    type={showAccountPassword ? 'text' : 'password'}
                    value={accountPassword}
                    onChange={(e) => setAccountPassword(e.target.value)}
                    placeholder={
                      accountsByUserId.get(String(editingUser.id))?.hasPassword
                        ? '設定済み（空欄のまま保存すると既存パスワードを維持）'
                        : 'メールパスワードを入力'
                    }
                    autoComplete="new-password"
                    className="w-full pl-3 pr-10 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAccountPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title={showAccountPassword ? '隠す' : '表示'}
                  >
                    {showAccountPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={accountEnabled}
                  onChange={(e) => setAccountEnabled(e.target.checked)}
                  className="rounded text-indigo-600"
                />
                このメンバーのメール閲覧を有効にする（サイドバーに「メール」を表示）
              </label>

              {accountModalMessage && (
                <div
                  className={`rounded-xl border px-3 py-2.5 text-xs flex items-start gap-2 ${
                    accountModalMessage.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {accountModalMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{accountModalMessage.text}</span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                {accountsByUserId.get(String(editingUser.id)) ? (
                  <button
                    type="button"
                    onClick={() => handleTestMemberAccount(String(editingUser.id), true)}
                    disabled={testingUserId === String(editingUser.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {testingUserId === String(editingUser.id) ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    ログインテスト
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="px-4 py-2 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    閉じる
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingAccount}
                    className="px-4 py-2 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {isSavingAccount && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    保存する
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* サーバー削除確認モーダル */}
      {deletingServer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setDeletingServer(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              メールサーバー設定を削除しますか？
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              「<strong>{deletingServer.name}</strong>」を削除します。このサーバーに割り当てられているメンバーがいる場合は先に別サーバーへ変更するか割り当てを解除してください。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingServer(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteServer}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}

      {/* メンバー割り当て解除確認モーダル */}
      {deletingAccountUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={() => setDeletingAccountUser(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              メール割り当てを解除しますか？
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              <strong>{deletingAccountUser.name}</strong>さんの登録済みメールID・暗号化パスワードを削除し、サイドバーから「メール」メニューを非表示にします。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingAccountUser(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAccount}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer"
              >
                解除する
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
