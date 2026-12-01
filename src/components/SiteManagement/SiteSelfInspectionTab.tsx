import React, { useMemo, useState } from 'react';
import {
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Database,
  FileSpreadsheet,
  FileText,
  Loader2,
  Save,
  AlertCircle,
} from 'lucide-react';
import { Site } from '../../types/site';
import { OfficeMaster, User } from '../../types';
import { SelfInspectionCheckItemDef } from '../../types/selfInspection';
import {
  BUILDING_USE_MASTERS,
  DOOR_TYPE_MASTERS,
  EG_MOUNT_MASTERS,
  MOTOR_MASTERS,
  OPENING_METHOD_MASTERS,
  POWER_SWITCH_MASTERS,
} from '../../constants/selfInspectionMasters';
import { SelfInspectionPrintPreview } from './SelfInspectionPrintPreview';
import {
  SiteSelfInspectionController,
  useSiteSelfInspection,
} from './useSiteSelfInspection';
import {
  MasterComboInput,
  SelfInspectionCrmDoorSection,
  SelfInspectionDoorSelectorBar,
  SelfInspectionSensorSection,
} from './SelfInspectionSharedSections';

interface SiteSelfInspectionTabProps {
  currentSite: Site;
  currentUser: User;
  offices?: OfficeMaster[];
  liveSubParts?: Array<Record<string, any>>;
  controller?: SiteSelfInspectionController;
}

export const SiteSelfInspectionTab: React.FC<SiteSelfInspectionTabProps> = ({
  currentSite,
  currentUser,
  offices = [],
  liveSubParts = [],
  controller: externalController,
}) => {
  const internalController = useSiteSelfInspection({
    currentSite,
    currentUser,
    liveSubParts,
    enabled: !externalController,
  });
  const controller = externalController || internalController;

  const {
    effectiveConfig,
    record,
    setRecord,
    selectedDoorIdx,
    setSelectedDoorIdx,
    isLoading,
    isSavedRecord,
    hasUnsavedChanges,
    isSaving,
    isSyncingInventory,
    isExportingExcel,
    statusNotice,
    setStatusNotice,
    handleSyncFromInventory,
    handleSave,
    handleExportExcel,
    updateDoor,
    updateDoorCheck,
    handleSwapOuterInnerSensors,
    handleBatchOkForDoor,
    handleAddDoor,
    handleDuplicateDoor,
    handleRemoveDoor,
  } = controller;

  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [showCrmHeader, setShowCrmHeader] = useState(false);
  const [showCrmDoorDetails, setShowCrmDoorDetails] = useState(false);
  const orderedCategories = useMemo(
    () => [...effectiveConfig.categories].sort((a, b) => a.order - b.order),
    [effectiveConfig.categories]
  );

  if (isLoading || !record) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
        <span>自主検査書を読み込んでいます...</span>
      </div>
    );
  }

  const currentDoor = record.doors[selectedDoorIdx] || record.doors[0];

  const renderCheckInput = (item: SelfInspectionCheckItemDef, doorIdx: number, val: string) => {
    if (item.inputType === 'number') {
      return (
        <div className="flex items-center gap-1.5 justify-end">
          <input
            type="text"
            inputMode="decimal"
            value={val}
            onChange={(e) => updateDoorCheck(doorIdx, item.key, e.target.value)}
            placeholder={item.placeholder || '数値入力'}
            className="w-28 px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs text-right font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          {item.unit && <span className="text-[11px] text-slate-500 font-medium">{item.unit}</span>}
        </div>
      );
    }

    if (item.inputType === 'text') {
      return (
        <input
          type="text"
          value={val}
          onChange={(e) => updateDoorCheck(doorIdx, item.key, e.target.value)}
          placeholder={item.placeholder || '入力...'}
          className="w-44 px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        />
      );
    }

    if (item.inputType === 'select') {
      return (
        <select
          value={val}
          onChange={(e) => updateDoorCheck(doorIdx, item.key, e.target.value)}
          className="px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        >
          <option value="">選択...</option>
          {(item.options || []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    // judgement（判定記号ボタン群）
    return (
      <div className="flex flex-wrap items-center justify-end gap-1">
        {effectiveConfig.judgementOptions.map((opt) => {
          const isSelected = val === opt.code;
          const activeClass =
            opt.tone === 'emerald'
              ? 'bg-emerald-600 text-white border-emerald-600'
              : opt.tone === 'rose'
                ? 'bg-rose-600 text-white border-rose-600'
                : opt.tone === 'amber'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : opt.tone === 'indigo'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-600 text-white border-slate-600';
          return (
            <button
              key={opt.code}
              type="button"
              onClick={() => updateDoorCheck(doorIdx, item.key, isSelected ? '' : opt.code)}
              title={opt.label}
              className={`min-w-[32px] h-7 px-2 rounded-md border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                isSelected
                  ? activeClass
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {opt.code}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* 上部アクションバー（エメラルド系統・入力タブと統一） */}
      <div
        className={`p-3.5 bg-emerald-50/45 border border-l-4 border-l-emerald-500 rounded-xl flex flex-wrap items-center justify-between gap-3 transition-shadow ${
          hasUnsavedChanges
            ? 'border-amber-300 ring-1 ring-amber-200/80'
            : 'border-emerald-200'
        }`}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-bold text-sm text-slate-900 whitespace-nowrap">自動ドア自主検査書</h4>
            <span className="px-2 py-0.5 rounded-md bg-white/85 border border-emerald-200 text-emerald-700 text-[10px] font-bold whitespace-nowrap">
              自主検査書・CRM連動
            </span>
            <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
              全 {record.doors.length} 台
            </span>
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>{isSavedRecord ? `保存済 (${record.updatedByName || record.inspectorName})` : '未保存（現場・在庫から初期生成）'}</span>
            <span aria-hidden="true">·</span>
            <span>適用様式: {effectiveConfig.officeName || '全社共通'}</span>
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
            disabled={isSyncingInventory}
            className="px-3 py-1.5 bg-white hover:bg-emerald-50/70 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            title="在庫データベースから最新の部品明細を取得し、空欄や候補へ自動反映します"
          >
            {isSyncingInventory ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5 text-emerald-600" />}
            <span>在庫DBから自動反映</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className={`px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
              hasUnsavedChanges ? 'ring-2 ring-amber-300/80' : ''
            }`}
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>保存</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPrintPreview(true)}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>自主検査書 印刷 / PDF</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={isExportingExcel}
            className="px-3 py-1.5 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            title="A〜BT列（72列）のCRM取込用Excelファイルを出力します"
          >
            {isExportingExcel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
            <span>CRM連携 Excel出力</span>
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

      {/* 自主検査書 基本ヘッダー */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">検査日</label>
            <input
              type="date"
              value={record.inspectionDate}
              onChange={(e) => setRecord({ ...record, inspectionDate: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">担当（検査者）</label>
            <input
              type="text"
              value={record.inspectorName}
              onChange={(e) => setRecord({ ...record, inspectorName: e.target.value })}
              placeholder="検査担当者名"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">図面番号</label>
            <input
              type="text"
              value={record.drawingNo}
              onChange={(e) => setRecord({ ...record, drawingNo: e.target.value })}
              placeholder="例: DRW-2026-001"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">適用拠点様式</label>
            <select
              value={record.officeId || 'default'}
              onChange={(e) => {
                const off = offices.find((o) => String(o.id) === e.target.value);
                setRecord({
                  ...record,
                  officeId: e.target.value,
                  officeName: off?.name || '全社共通',
                });
              }}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
            >
              <option value="default">全社共通（デフォルト）</option>
              {offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* CRM連携用 現場・取引先ヘッダー（折りたたみ） */}
        <div className="pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowCrmHeader((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-indigo-700 transition-colors cursor-pointer"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                showCrmHeader ? 'rotate-0' : '-rotate-90'
              }`}
            />
            <span>CRM連携用 現場・取引先情報（管理番号・契約先・設計事務所・サッシ業者・施主・建物用途）</span>
          </button>

          {showCrmHeader && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">管理番号 (A列)</label>
                <input
                  type="text"
                  value={record.managementNo}
                  onChange={(e) => setRecord({ ...record, managementNo: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">契約先 (B列)</label>
                <input
                  type="text"
                  value={record.contractClient}
                  onChange={(e) => setRecord({ ...record, contractClient: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">工事名称 (C列)</label>
                <input
                  type="text"
                  value={record.constructionName}
                  onChange={(e) => setRecord({ ...record, constructionName: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建物用途 (BT列)</label>
                <MasterComboInput
                  listId="dl-building-use"
                  options={BUILDING_USE_MASTERS}
                  value={record.buildingUse}
                  onChange={(val) => setRecord({ ...record, buildingUse: val })}
                  placeholder="例: 商業施設, 事務所"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建物名称 (D列)</label>
                <input
                  type="text"
                  value={record.buildingName}
                  onChange={(e) => setRecord({ ...record, buildingName: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建物名称カナ（半角） (E列)</label>
                <input
                  type="text"
                  value={record.buildingNameKana}
                  onChange={(e) => setRecord({ ...record, buildingNameKana: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">郵便番号 (F列)</label>
                <input
                  type="text"
                  value={record.postalCode}
                  onChange={(e) => setRecord({ ...record, postalCode: e.target.value })}
                  placeholder="例: 460-0000"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">入力者 (Q列)</label>
                <input
                  type="text"
                  value={record.siteInputBy}
                  onChange={(e) => setRecord({ ...record, siteInputBy: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建物住所 (G列)</label>
                <input
                  type="text"
                  value={record.buildingAddress}
                  onChange={(e) => setRecord({ ...record, buildingAddress: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建設会社 (H列)</label>
                <input
                  type="text"
                  value={record.constructionCompany}
                  onChange={(e) => setRecord({ ...record, constructionCompany: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建設会社 連絡先 (I列)</label>
                <input
                  type="text"
                  value={record.constructionCompanyContact}
                  onChange={(e) => setRecord({ ...record, constructionCompanyContact: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">設計事務所 (J列)</label>
                <input
                  type="text"
                  value={record.designOffice}
                  onChange={(e) => setRecord({ ...record, designOffice: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">設計事務所 連絡先 (K列)</label>
                <input
                  type="text"
                  value={record.designOfficeContact}
                  onChange={(e) => setRecord({ ...record, designOfficeContact: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">サッシ業者 (L列)</label>
                <input
                  type="text"
                  value={record.sashVendor}
                  onChange={(e) => setRecord({ ...record, sashVendor: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">サッシ業者 連絡先 (M列)</label>
                <input
                  type="text"
                  value={record.sashVendorContact}
                  onChange={(e) => setRecord({ ...record, sashVendorContact: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">施主 (N列)</label>
                <input
                  type="text"
                  value={record.ownerName}
                  onChange={(e) => setRecord({ ...record, ownerName: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">施主 連絡先 (O列)</label>
                <input
                  type="text"
                  value={record.ownerContact}
                  onChange={(e) => setRecord({ ...record, ownerContact: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">現場備考 (P列)</label>
                <input
                  type="text"
                  value={record.siteRemarks}
                  onChange={(e) => setRecord({ ...record, siteRemarks: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 扉（台数）切替タブバー（入力タブと共通コンポーネント） */}
      <SelfInspectionDoorSelectorBar
        doors={record.doors}
        selectedDoorIdx={selectedDoorIdx}
        onSelectDoor={setSelectedDoorIdx}
        onAddDoor={handleAddDoor}
        onDuplicateDoor={handleDuplicateDoor}
        onRemoveDoor={handleRemoveDoor}
      />

      {/* 選択中の扉 入力エリア */}
      {currentDoor && (
        <div className="space-y-4">
          {/* 1. 扉諸元・動作・電源スイッチ */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h5 className="font-bold text-xs text-slate-900">
                1. 扉諸元・電源スイッチ・動作設定（NO.{currentDoor.doorIndex}）
              </h5>
              <span className="text-[11px] text-slate-400">自主検査書＋CRM両方に連動</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">階数</label>
                <input
                  type="text"
                  value={currentDoor.floor}
                  onChange={(e) => updateDoor(selectedDoorIdx, { floor: e.target.value })}
                  placeholder="例: 1F, B1F"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">建具番号（符号）</label>
                <input
                  type="text"
                  value={currentDoor.fittingNo}
                  onChange={(e) => updateDoor(selectedDoorIdx, { fittingNo: e.target.value })}
                  placeholder="例: AW7, AD1"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">エンジン機種（モーター）</label>
                <MasterComboInput
                  listId="dl-motor-master"
                  options={MOTOR_MASTERS}
                  value={currentDoor.engineModel}
                  onChange={(val) => updateDoor(selectedDoorIdx, { engineModel: val })}
                  placeholder="例: 160KLCM"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">エンジン シリアルNo.</label>
                <input
                  type="text"
                  value={currentDoor.engineSerialNo}
                  onChange={(e) => updateDoor(selectedDoorIdx, { engineSerialNo: e.target.value })}
                  placeholder="現場で銘板No.を入力"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">ドア種類</label>
                <select
                  value={currentDoor.doorType}
                  onChange={(e) => updateDoor(selectedDoorIdx, { doorType: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                >
                  <option value="">選択してください</option>
                  {DOOR_TYPE_MASTERS.map((dt) => (
                    <option key={dt.code} value={dt.label}>
                      {dt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">開閉方式</label>
                <MasterComboInput
                  listId="dl-opening-method"
                  options={OPENING_METHOD_MASTERS}
                  value={currentDoor.openingMethod}
                  onChange={(val) => updateDoor(selectedDoorIdx, { openingMethod: val })}
                  placeholder="例: 両引, 片引"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">取付方法（EG納まり）</label>
                <MasterComboInput
                  listId="dl-mount-method"
                  options={EG_MOUNT_MASTERS}
                  value={currentDoor.mountMethod}
                  onChange={(val) => updateDoor(selectedDoorIdx, { mountMethod: val })}
                  placeholder="例: 無目, 天井, 直付"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">電源スイッチ位置</label>
                <div className="grid grid-cols-3 gap-1">
                  {POWER_SWITCH_MASTERS.map((ps) => {
                    const active = currentDoor.powerSwitchPos === ps.crmVal;
                    return (
                      <button
                        key={ps.code}
                        type="button"
                        onClick={() => updateDoor(selectedDoorIdx, { powerSwitchPos: active ? '' : ps.crmVal })}
                        className={`py-1.5 px-1 rounded-md border text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {ps.crmVal}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">有効開口 (mm)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={currentDoor.effectiveOpeningMm}
                  onChange={(e) => updateDoor(selectedDoorIdx, { effectiveOpeningMm: e.target.value })}
                  placeholder="例: 1200"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">開速度 (9〜1 / mm/sec)</label>
                <input
                  type="text"
                  value={currentDoor.openSpeed}
                  onChange={(e) => updateDoor(selectedDoorIdx, { openSpeed: e.target.value })}
                  placeholder="例: 7 または 450"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">閉速度 (9〜1 / mm/sec)</label>
                <input
                  type="text"
                  value={currentDoor.closeSpeed}
                  onChange={(e) => updateDoor(selectedDoorIdx, { closeSpeed: e.target.value })}
                  placeholder="例: 4 または 250"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">開き保持時間 (秒)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={currentDoor.holdOpenTimeSec}
                  onChange={(e) => updateDoor(selectedDoorIdx, { holdOpenTimeSec: e.target.value })}
                  placeholder="例: 1.5"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* 2. 起動センサー・補助光線（入力タブと共通コンポーネント） */}
          <SelfInspectionSensorSection
            door={currentDoor}
            doorIdx={selectedDoorIdx}
            onUpdateDoor={updateDoor}
            onSwapOuterInner={handleSwapOuterInnerSensors}
            idPrefix="export-tab"
          />

          {/* 3. 自主検査チェック項目（拠点様式連動） */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h5 className="font-bold text-xs text-slate-900">
                  3. 自主検査チェック項目（NO.{currentDoor.doorIndex}）
                </h5>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  管理画面の「自主検査書様式（拠点別）」で項目追加・数値欄追加・判定記号のカスタマイズが可能です。
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleBatchOkForDoor(selectedDoorIdx)}
                className="px-3 py-1.5 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>判定項目を一括「{effectiveConfig.judgementOptions[0]?.code || '○'}」</span>
              </button>
            </div>

            <div className="divide-y divide-slate-200">
              {orderedCategories.map((cat) => {
                const items = effectiveConfig.checkItems
                  .filter((i) => i.isActive && i.category === cat.id)
                  .sort((a, b) => a.order - b.order);
                if (items.length === 0) return null;

                return (
                  <div key={cat.id} className="p-3.5 space-y-2">
                    <div className="text-xs font-bold text-slate-800">{cat.name}</div>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                      {items.map((item) => (
                        <div
                          key={item.key}
                          className="px-3 py-2 bg-white hover:bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="text-xs text-slate-800 min-w-0">
                            <span>{item.label}</span>
                            {item.inputType === 'number' && item.unit && (
                              <span className="text-[11px] text-slate-400 ml-1">({item.unit})</span>
                            )}
                          </div>
                          <div className="shrink-0">
                            {renderCheckInput(item, selectedDoorIdx, currentDoor.checkResults?.[item.key] ?? '')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4. CRM台帳 詳細補完（入力タブと共通コンポーネント） */}
          <SelfInspectionCrmDoorSection
            door={currentDoor}
            doorIdx={selectedDoorIdx}
            onUpdateDoor={updateDoor}
            isOpen={showCrmDoorDetails}
            onToggle={() => setShowCrmDoorDetails((v) => !v)}
            idPrefix="export-tab"
          />

          {/* 5. 連絡事項（自主検査書下部） */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <label className="block font-bold text-xs text-slate-900">
              5. 連絡事項（自主検査書 下部記入欄）
            </label>
            <textarea
              rows={3}
              value={record.contactNotes}
              onChange={(e) => setRecord({ ...record, contactNotes: e.target.value })}
              placeholder="現場特有の注意点、引き継ぎ事項、調整メモなどを記入..."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
        </div>
      )}

      {/* A4印刷プレビューモーダル */}
      <SelfInspectionPrintPreview
        isOpen={showPrintPreview}
        onClose={() => setShowPrintPreview(false)}
        record={record}
        config={effectiveConfig}
        onExportExcel={handleExportExcel}
      />
    </div>
  );
};
