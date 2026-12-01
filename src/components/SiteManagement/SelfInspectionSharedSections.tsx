import React from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  Copy,
  Plus,
  Trash2,
} from 'lucide-react';
import { SelfInspectionDoorRecord } from '../../types/selfInspection';
import {
  BASEPLATE_MASTERS,
  BELT_MASTERS,
  CB_MASTERS,
  ELECTRIC_LOCK_MASTERS,
  FIRE_ALARM_SIGNAL_OPTIONS,
  FIRE_EQUIPMENT_MASTERS,
  GLASS_MASTERS,
  MATERIAL_MASTERS,
  ROLLER_MASTERS,
  SENSOR_MASTERS,
  STICKER_MASTERS,
  SUB_SENSOR_MASTERS,
  YES_NO_MASTERS,
} from '../../constants/selfInspectionMasters';

/** 検索・自由入力対応コンボボックス（datalist 利用でマスター候補＋手入力の両立） */
export const MasterComboInput: React.FC<{
  listId: string;
  options: string[];
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
}> = ({ listId, options, value, onChange, placeholder, className }) => (
  <>
    <input
      type="text"
      list={listId}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={
        className ||
        'w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500'
      }
    />
    <datalist id={listId}>
      {options.map((opt) => (
        <option key={opt} value={opt} />
      ))}
    </datalist>
  </>
);

/** 扉（台数）切替タブバー */
export const SelfInspectionDoorSelectorBar: React.FC<{
  doors: SelfInspectionDoorRecord[];
  selectedDoorIdx: number;
  onSelectDoor: (idx: number) => void;
  onAddDoor: () => void;
  onDuplicateDoor: (idx: number) => void;
  onRemoveDoor: (idx: number) => void;
}> = ({
  doors,
  selectedDoorIdx,
  onSelectDoor,
  onAddDoor,
  onDuplicateDoor,
  onRemoveDoor,
}) => (
  <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/40 border border-emerald-200/80 rounded-xl px-3 py-2">
    <div className="flex flex-wrap items-center gap-1.5">
      {doors.map((d, idx) => {
        const isSelected = idx === selectedDoorIdx;
        return (
          <button
            key={d.id}
            type="button"
            onClick={() => onSelectDoor(idx)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap font-mono tabular-nums ${
              isSelected
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
            }`}
          >
            NO.{d.doorIndex} {d.fittingNo ? `(${d.fittingNo})` : ''}
          </button>
        );
      })}
      <button
        type="button"
        onClick={onAddDoor}
        className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-emerald-700 bg-white border border-dashed border-emerald-300 hover:bg-emerald-50 flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>扉を追加</span>
      </button>
    </div>

    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={() => onDuplicateDoor(selectedDoorIdx)}
        className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-700 hover:bg-white border border-transparent hover:border-emerald-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
        title="現在の扉の仕様を複製して新しい扉を追加（シリアルNo.は空欄になります）"
      >
        <Copy className="w-3.5 h-3.5" />
        <span>この扉を複製</span>
      </button>
      {doors.length > 1 && (
        <button
          type="button"
          onClick={() => onRemoveDoor(selectedDoorIdx)}
          className="px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>削除</span>
        </button>
      )}
    </div>
  </div>
);

/** 2. 起動センサー・補助センサー・その他スイッチ（自主検査書・入力タブ共通コンポーネント） */
export const SelfInspectionSensorSection: React.FC<{
  door: SelfInspectionDoorRecord;
  doorIdx: number;
  onUpdateDoor: (doorIdx: number, patch: Partial<SelfInspectionDoorRecord>) => void;
  onSwapOuterInner: (doorIdx: number) => void;
  idPrefix?: string;
}> = ({ door, doorIdx, onUpdateDoor, onSwapOuterInner, idPrefix = 'si' }) => {
  const sensorCandidates = (door.inventoryCandidates || []).filter(
    (c) => c.partCategory === 'sensor' || c.partCategory === 'sub_sensor' || c.partCategory === 'beam'
  );

  return (
    <div className="bg-white border border-emerald-200/80 border-l-4 border-l-emerald-500 rounded-xl overflow-hidden">
      <div className="px-4 py-3 bg-emerald-50/55 border-b border-emerald-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="font-bold text-xs text-slate-900">
              2. 起動センサー・補助センサー・その他スイッチ（EGボックスより観て）
            </h5>
            <span className="px-2 py-0.5 rounded-md bg-white/85 border border-emerald-200 text-emerald-700 text-[10px] font-bold whitespace-nowrap">
              自主検査書・CRM連動
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            在庫DBから抽出したセンサーは暫定配置されます。外・内が逆の場合はワンタップで入れ替えできます。
          </p>
        </div>
        <button
          type="button"
          onClick={() => onSwapOuterInner(doorIdx)}
          className="px-2.5 py-1 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span>外側 ↔ 内側 を入替</span>
        </button>
      </div>

      <div className="p-4 space-y-3">

      {/* この建具に紐づく在庫センサー候補のクイック割当パネル */}
      {sensorCandidates.length > 0 && (
        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-600">
            在庫明細から検出されたセンサー候補（ボタンで各枠へワンタップ割当）:
          </div>
          <div className="space-y-1">
            {sensorCandidates.map((cand, cIdx) => {
              const modelName = cand.matchedMaster || cand.partName;
              return (
                <div
                  key={`cand-${cIdx}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-slate-200/70 last:border-b-0 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-slate-900">{modelName}</span>
                    {cand.partName !== modelName && (
                      <span className="text-[11px] text-slate-500 ml-1.5">({cand.partName})</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUpdateDoor(doorIdx, { outerSensorMain: modelName })}
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 rounded cursor-pointer"
                    >
                      外起動
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateDoor(doorIdx, { outerSensorSub: modelName })}
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 rounded cursor-pointer"
                    >
                      外補助
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateDoor(doorIdx, { innerSensorMain: modelName })}
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 rounded cursor-pointer"
                    >
                      内起動
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateDoor(doorIdx, { innerSensorSub: modelName })}
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 rounded cursor-pointer"
                    >
                      内補助
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateDoor(doorIdx, { beamSensor: modelName })}
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 rounded cursor-pointer"
                    >
                      補助光線
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">外側：起動センサー型式</label>
          <MasterComboInput
            listId={`${idPrefix}-dl-sensor-master`}
            options={SENSOR_MASTERS}
            value={door.outerSensorMain}
            onChange={(val) => onUpdateDoor(doorIdx, { outerSensorMain: val })}
            placeholder="例: OA-215V"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">外側：補助センサー型式</label>
          <MasterComboInput
            listId={`${idPrefix}-dl-sub-sensor-master`}
            options={SUB_SENSOR_MASTERS}
            value={door.outerSensorSub}
            onChange={(val) => onUpdateDoor(doorIdx, { outerSensorSub: val })}
            placeholder="例: OS-10P"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">補助光線（安全光線）型式</label>
          <MasterComboInput
            listId={`${idPrefix}-dl-beam-master`}
            options={SUB_SENSOR_MASTERS}
            value={door.beamSensor}
            onChange={(val) => onUpdateDoor(doorIdx, { beamSensor: val })}
            placeholder="例: OS-10P"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">内側：起動センサー型式</label>
          <MasterComboInput
            listId={`${idPrefix}-dl-sensor-inner`}
            options={SENSOR_MASTERS}
            value={door.innerSensorMain}
            onChange={(val) => onUpdateDoor(doorIdx, { innerSensorMain: val })}
            placeholder="例: HA-T520"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">内側：補助センサー型式</label>
          <MasterComboInput
            listId={`${idPrefix}-dl-sub-sensor-inner`}
            options={SUB_SENSOR_MASTERS}
            value={door.innerSensorSub}
            onChange={(val) => onUpdateDoor(doorIdx, { innerSensorSub: val })}
            placeholder="例: OS-10P"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">その他起動スイッチ / 電気錠 / 火報信号</label>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={door.otherSwitch}
              onChange={(e) => onUpdateDoor(doorIdx, { otherSwitch: e.target.value })}
              placeholder="その他SW"
              className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
            <select
              value={door.fireAlarmSignal}
              onChange={(e) => onUpdateDoor(doorIdx, { fireAlarmSignal: e.target.value })}
              className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
              title="火報信号 (1.オープン / 2.クローズ)"
            >
              {FIRE_ALARM_SIGNAL_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  火報: {opt}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};

/** 4. CRM連携用 扉詳細・部材・ロット番号（自主検査書・入力タブ共通コンポーネント） */
export const SelfInspectionCrmDoorSection: React.FC<{
  door: SelfInspectionDoorRecord;
  doorIdx: number;
  onUpdateDoor: (doorIdx: number, patch: Partial<SelfInspectionDoorRecord>) => void;
  isOpen: boolean;
  onToggle: () => void;
  idPrefix?: string;
}> = ({ door, doorIdx, onUpdateDoor, isOpen, onToggle, idPrefix = 'si' }) => (
  <div className="bg-white border border-emerald-200/80 border-l-4 border-l-emerald-500 rounded-xl overflow-hidden">
    <button
      type="button"
      onClick={onToggle}
      className="w-full px-4 py-3 bg-emerald-50/55 hover:bg-emerald-50 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
      aria-expanded={isOpen}
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <ChevronDown
          className={`w-4 h-4 text-emerald-500 transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-0' : '-rotate-90'
          }`}
        />
        <span className="font-bold text-xs text-slate-900">
          4. CRM連携用 扉詳細・部材・ロット番号（NO.{door.doorIndex} / 任意補完）
        </span>
        <span className="px-2 py-0.5 rounded-md bg-white/85 border border-emerald-200 text-emerald-700 text-[10px] font-bold whitespace-nowrap">
          自主検査書・CRM連動
        </span>
      </div>
      <span className="text-[11px] text-emerald-700 font-semibold whitespace-nowrap">
        {isOpen ? '折りたたむ' : '展開して編集'}
      </span>
    </button>

    {isOpen && (
      <div className="p-4 space-y-4 border-t border-emerald-100 text-xs">
        {/* 建具仕様 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">設置場所 (T列)</label>
            <input
              type="text"
              value={door.location}
              onChange={(e) => onUpdateDoor(doorIdx, { location: e.target.value })}
              placeholder="例: 正面玄関"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">設置場所カナ（半角） (U列)</label>
            <input
              type="text"
              value={door.locationKana}
              onChange={(e) => onUpdateDoor(doorIdx, { locationKana: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">建具材質 (V列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-material`}
              options={MATERIAL_MASTERS}
              value={door.doorMaterial}
              onChange={(val) => onUpdateDoor(doorIdx, { doorMaterial: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">メーカー (W列)</label>
            <input
              type="text"
              value={door.manufacturer}
              onChange={(e) => onUpdateDoor(doorIdx, { manufacturer: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">台板寸法 (Z列)</label>
            <input
              type="text"
              value={door.baseplateDimension}
              onChange={(e) => onUpdateDoor(doorIdx, { baseplateDimension: e.target.value })}
              placeholder="例: 4950"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">コーナーブラケット (AA列)</label>
            <input
              type="text"
              value={door.cornerBracket}
              onChange={(e) => onUpdateDoor(doorIdx, { cornerBracket: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">扉重量 (AB列)</label>
            <input
              type="text"
              value={door.doorWeight}
              onChange={(e) => onUpdateDoor(doorIdx, { doorWeight: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">HP寸法 (AE列)</label>
            <input
              type="text"
              value={door.hpDimension}
              onChange={(e) => onUpdateDoor(doorIdx, { hpDimension: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">扉サイズH (AC列)</label>
            <input
              type="text"
              value={door.doorSizeH}
              onChange={(e) => onUpdateDoor(doorIdx, { doorSizeH: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">扉サイズW (AD列)</label>
            <input
              type="text"
              value={door.doorSizeW}
              onChange={(e) => onUpdateDoor(doorIdx, { doorSizeW: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">ガラス (AF列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-glass`}
              options={GLASS_MASTERS}
              value={door.glassType}
              onChange={(val) => onUpdateDoor(doorIdx, { glassType: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">防火区画 (AH列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-fire-comp`}
              options={YES_NO_MASTERS}
              value={door.fireCompartment}
              onChange={(val) => onUpdateDoor(doorIdx, { fireCompartment: val })}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">防火設備 (AI列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-fire-equip`}
              options={FIRE_EQUIPMENT_MASTERS}
              value={door.fireProtectionEquipment}
              onChange={(val) => onUpdateDoor(doorIdx, { fireProtectionEquipment: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">非常電源 (AJ列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-emerg-pwr`}
              options={YES_NO_MASTERS}
              value={door.emergencyPower}
              onChange={(val) => onUpdateDoor(doorIdx, { emergencyPower: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">壁SW (AO列)</label>
            <input
              type="text"
              value={door.wallSwitch}
              onChange={(e) => onUpdateDoor(doorIdx, { wallSwitch: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">防護柵 (AR列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-fence`}
              options={YES_NO_MASTERS}
              value={door.protectiveFence}
              onChange={(val) => onUpdateDoor(doorIdx, { protectiveFence: val })}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">連絡先ステッカー (AP列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-contact-st`}
              options={STICKER_MASTERS}
              value={door.contactSticker}
              onChange={(val) => onUpdateDoor(doorIdx, { contactSticker: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">注意ステッカー (AQ列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-caution-st`}
              options={STICKER_MASTERS}
              value={door.cautionSticker}
              onChange={(val) => onUpdateDoor(doorIdx, { cautionSticker: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">モーター取付日 (AU列)</label>
            <input
              type="date"
              value={door.engineInstallDate}
              onChange={(e) => onUpdateDoor(doorIdx, { engineInstallDate: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">CB（改造） (AV列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-cb-master`}
              options={CB_MASTERS}
              value={door.cbModel}
              onChange={(val) => onUpdateDoor(doorIdx, { cbModel: val })}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">CB製造№ (AX列)</label>
            <input
              type="text"
              value={door.cbSerialNo}
              onChange={(e) => onUpdateDoor(doorIdx, { cbSerialNo: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">CB取付日 (AY列)</label>
            <input
              type="date"
              value={door.cbInstallDate}
              onChange={(e) => onUpdateDoor(doorIdx, { cbInstallDate: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">電気錠 本体 (AZ列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-elock`}
              options={ELECTRIC_LOCK_MASTERS}
              value={door.electricLockModel}
              onChange={(val) => onUpdateDoor(doorIdx, { electricLockModel: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">電気錠 ロット番号 (BA列)</label>
            <input
              type="text"
              value={door.electricLockLot}
              onChange={(e) => onUpdateDoor(doorIdx, { electricLockLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">電気錠 CB (BB列)</label>
            <input
              type="text"
              value={door.electricLockCbModel}
              onChange={(e) => onUpdateDoor(doorIdx, { electricLockCbModel: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">電気錠 CB ロット番号 (BC列)</label>
            <input
              type="text"
              value={door.electricLockCbLot}
              onChange={(e) => onUpdateDoor(doorIdx, { electricLockCbLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">外起動 ロット番号 (BE列)</label>
            <input
              type="text"
              value={door.outerSensorMainLot}
              onChange={(e) => onUpdateDoor(doorIdx, { outerSensorMainLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">外補助 ロット番号 (BG列)</label>
            <input
              type="text"
              value={door.outerSensorSubLot}
              onChange={(e) => onUpdateDoor(doorIdx, { outerSensorSubLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">内起動 ロット番号 (BI列)</label>
            <input
              type="text"
              value={door.innerSensorMainLot}
              onChange={(e) => onUpdateDoor(doorIdx, { innerSensorMainLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">内補助 ロット番号 (BK列)</label>
            <input
              type="text"
              value={door.innerSensorSubLot}
              onChange={(e) => onUpdateDoor(doorIdx, { innerSensorSubLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">補助光線 ロット番号 (BM列)</label>
            <input
              type="text"
              value={door.beamSensorLot}
              onChange={(e) => onUpdateDoor(doorIdx, { beamSensorLot: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">戸車 (BN列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-roller`}
              options={ROLLER_MASTERS}
              value={door.roller}
              onChange={(val) => onUpdateDoor(doorIdx, { roller: val })}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">ベルト (BO列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-belt`}
              options={BELT_MASTERS}
              value={door.belt}
              onChange={(val) => onUpdateDoor(doorIdx, { belt: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">台板 (BQ列)</label>
            <MasterComboInput
              listId={`${idPrefix}-dl-baseplate`}
              options={BASEPLATE_MASTERS}
              value={door.baseplate}
              onChange={(val) => onUpdateDoor(doorIdx, { baseplate: val })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">ドア台帳入力者 (AM列)</label>
            <input
              type="text"
              value={door.doorLedgerInputBy}
              onChange={(e) => onUpdateDoor(doorIdx, { doorLedgerInputBy: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">工事入力者 (BS列)</label>
            <input
              type="text"
              value={door.constructionInputBy}
              onChange={(e) => onUpdateDoor(doorIdx, { constructionInputBy: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">仕様備考 (AL列)</label>
            <input
              type="text"
              value={door.specRemarks}
              onChange={(e) => onUpdateDoor(doorIdx, { specRemarks: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">部材備考 (BR列)</label>
            <input
              type="text"
              value={door.partsRemarks}
              onChange={(e) => onUpdateDoor(doorIdx, { partsRemarks: e.target.value })}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>
        </div>
      </div>
    )}
  </div>
);
