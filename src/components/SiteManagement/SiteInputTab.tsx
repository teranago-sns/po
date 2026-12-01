import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Database,
  Loader2,
  Save,
} from 'lucide-react';
import { Site } from '../../types/site';
import { User } from '../../types';
import {
  SiteBasicInfoSection,
  SiteCodeAutoCheckState,
} from './SiteBasicInfoSection';
import { SiteSelfInspectionController } from './useSiteSelfInspection';
import {
  SelfInspectionCrmDoorSection,
  SelfInspectionDoorSelectorBar,
  SelfInspectionSensorSection,
} from './SelfInspectionSharedSections';

interface SiteInputTabProps {
  currentSite: Site;
  allUsers: User[];
  isEditingInfo: boolean;
  infoForm: Partial<Site>;
  setInfoForm: React.Dispatch<React.SetStateAction<Partial<Site>>>;
  isSavingInfo: boolean;
  isInventorySynced?: boolean;
  isSyncingInventory?: boolean;
  siteCodeAutoCheck?: SiteCodeAutoCheckState;
  onStartEditInfo: () => void;
  onSaveInfo: () => void;
  onCancelEditInfo: () => void;
  onSwitchTab: (
    tab: 'parts' | 'timeline' | 'schedule' | 'input' | 'info' | 'export',
    options?: { openInventoryLinker?: boolean }
  ) => void;
  selfInspection: SiteSelfInspectionController;
}

export const SiteInputTab: React.FC<SiteInputTabProps> = ({
  currentSite,
  allUsers,
  isEditingInfo,
  infoForm,
  setInfoForm,
  isSavingInfo,
  isInventorySynced = false,
  isSyncingInventory = false,
  siteCodeAutoCheck,
  onStartEditInfo,
  onSaveInfo,
  onCancelEditInfo,
  onSwitchTab,
  selfInspection,
}) => {
  const [showCrmDoorDetails, setShowCrmDoorDetails] = useState(true);

  const {
    record,
    selectedDoorIdx,
    setSelectedDoorIdx,
    isLoading,
    isSavedRecord,
    hasUnsavedChanges,
    isSaving,
    isSyncingInventory: isSyncingSelfInspection,
    statusNotice,
    setStatusNotice,
    handleSyncFromInventory,
    handleSave,
    updateDoor,
    handleSwapOuterInnerSensors,
    handleAddDoor,
    handleDuplicateDoor,
    handleRemoveDoor,
  } = selfInspection;

  const currentDoor = record ? record.doors[selectedDoorIdx] || record.doors[0] : null;

  return (
    <div className="space-y-4">
      {/* 1. 現場詳細情報（ダッシュボードと共通コンポーネント・インディゴ系統） */}
      <SiteBasicInfoSection
        currentSite={currentSite}
        allUsers={allUsers}
        isEditingInfo={isEditingInfo}
        infoForm={infoForm}
        setInfoForm={setInfoForm}
        isSaving={isSavingInfo}
        isInventorySynced={isInventorySynced}
        isSyncingInventory={isSyncingInventory}
        siteCodeAutoCheck={siteCodeAutoCheck}
        onStartEditInfo={onStartEditInfo}
        onSaveInfo={onSaveInfo}
        onCancelEditInfo={onCancelEditInfo}
        onSwitchTab={onSwitchTab}
        collapsible={false}
      />

      {/* 2. 起動センサー・4. CRM連携 入力セクション（自主検査書タブと共通・エメラルド系統） */}
      <div className="space-y-3">
        <div
          className={`p-3.5 bg-emerald-50/50 border border-l-4 border-l-emerald-500 rounded-xl flex flex-wrap items-center justify-between gap-3 transition-shadow ${
            hasUnsavedChanges
              ? 'border-amber-300 ring-1 ring-amber-200/80'
              : 'border-emerald-200'
          }`}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="font-bold text-sm text-slate-900 whitespace-nowrap">
                センサー・CRM連携データ入力
              </h4>
              <span className="px-2 py-0.5 rounded-md bg-white/85 border border-emerald-200 text-emerald-700 text-[10px] font-bold whitespace-nowrap">
                自主検査書・Excel連動
              </span>
              {record && (
                <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                  全 {record.doors.length} 台
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              自主検査書タブの「2. 起動センサー」「4. CRM連携」とリアルタイム連動します。
              {record && (
                <span className="ml-1.5">
                  ({isSavedRecord ? `保存済: ${record.updatedByName || record.inspectorName}` : '未保存'})
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasUnsavedChanges && (
              <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-bold whitespace-nowrap">
                未保存の変更あり
              </span>
            )}

            <button
              type="button"
              onClick={handleSyncFromInventory}
              disabled={isSyncingSelfInspection || isLoading || !record}
              className="px-3 py-1.5 bg-white hover:bg-emerald-50/70 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              title="在庫データベースから最新の部品明細を取得し、空欄や候補へ自動反映します"
            >
              {isSyncingSelfInspection ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Database className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>在庫DBから自動反映</span>
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || isLoading || !record}
              className={`px-3.5 py-1.5 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                hasUnsavedChanges
                  ? 'bg-emerald-600 hover:bg-emerald-700 ring-2 ring-amber-300/80'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>保存</span>
            </button>

            <button
              type="button"
              onClick={() => onSwitchTab('export')}
              className="px-2.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>自主検査書へ</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 通知バナー */}
        {statusNotice && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
              statusNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusNotice.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-[11px] font-bold underline cursor-pointer shrink-0"
            >
              閉じる
            </button>
          </div>
        )}

        {isLoading || !record ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs bg-white border border-slate-200 rounded-xl">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
            <span>センサー・CRM連携データを読み込んでいます...</span>
          </div>
        ) : (
          <>
            {/* 扉（台数）切替タブバー */}
            <SelfInspectionDoorSelectorBar
              doors={record.doors}
              selectedDoorIdx={selectedDoorIdx}
              onSelectDoor={setSelectedDoorIdx}
              onAddDoor={handleAddDoor}
              onDuplicateDoor={handleDuplicateDoor}
              onRemoveDoor={handleRemoveDoor}
            />

            {currentDoor && (
              <div className="space-y-4">
                {/* 2. 起動センサー・補助センサー・その他スイッチ（共通コンポーネント） */}
                <SelfInspectionSensorSection
                  door={currentDoor}
                  doorIdx={selectedDoorIdx}
                  onUpdateDoor={updateDoor}
                  onSwapOuterInner={handleSwapOuterInnerSensors}
                  idPrefix="input-tab"
                />

                {/* 4. CRM連携用 扉詳細・部材・ロット番号（共通コンポーネント） */}
                <SelfInspectionCrmDoorSection
                  door={currentDoor}
                  doorIdx={selectedDoorIdx}
                  onUpdateDoor={updateDoor}
                  isOpen={showCrmDoorDetails}
                  onToggle={() => setShowCrmDoorDetails((v) => !v)}
                  idPrefix="input-tab"
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
