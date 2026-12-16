import React, { useState, useEffect, useRef } from 'react';
import { X, GitMerge, ArrowRight, CheckCircle2, UserCheck, ShieldCheck, AlertCircle, Plus, Trash2, Building2, ShoppingBag, Calculator, Calendar, Save, Send, Paperclip, Loader2, UploadCloud, Store, Clock, CreditCard, FileText, UserPlus, Zap, Coins, Search } from 'lucide-react';
import { ApplicationType, WorkflowApplication, User, ApprovalFlowRule, ApprovalStepConfig, ItemMaster, PurchaseOrderItem, ApplicationStatus, AttachmentFile, OfficeMaster } from '../types';
import { findBestMatchingApprovalFlow, getFlowMatchBadge, buildApprovalRoutePreview } from '../utils/workflowHelpers';
import { resolveOffice } from '../utils/masterResolver';
import { ConfirmModal, ConfirmModalState } from './ConfirmModal';
import { ItemMasterPickerModal } from './Workflow/ItemMasterPickerModal';
import { uploadMultipleFiles } from '../utils/fileUpload';
import { markWorkflowAsRead } from '../utils/notifications';

interface ApplicationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (application: Omit<WorkflowApplication, 'id' | 'createdAt' | 'status'> & { id?: string; status?: ApplicationStatus }) => void;
  allUsers: User[];
  currentUser: User;
  approvalFlows?: ApprovalFlowRule[];
  initialData?: WorkflowApplication | null;
  itemMasters?: ItemMaster[];
  initialType?: ApplicationType;
  initialTitle?: string;
  initialDescription?: string;
  applications?: WorkflowApplication[];
  offices?: OfficeMaster[];
}

const typeLabels: Record<ApplicationType, string> = {
  purchase_order: '発注申請',
  purchase_request: '購入申請',
  inventory_issue: '補充申請',
  business_trip: '出張申請',
  gold_silver_daily_report: '金銀日報',
  other: 'その他',
};



export function ApplicationModal({
  isOpen,
  onClose,
  onSave,
  allUsers,
  currentUser,
  approvalFlows = [],
  initialData,
  itemMasters = [],
  initialType,
  initialTitle,
  initialDescription,
  applications = [],
  offices = [],
}: ApplicationModalProps) {
  const [type, setType] = useState<ApplicationType>('purchase_order');
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({ isOpen: false, title: '', message: '' });
  const [itemPickerState, setItemPickerState] = useState<
    { mode: 'single'; rowIndex: number } | { mode: 'multi' } | null
  >(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<number | ''>('');
  const [quantity, setQuantity] = useState<number | ''>('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [constructionDate, setConstructionDate] = useState('');

  // 金銀日報用拡張ステート
  const [previousBalance, setPreviousBalance] = useState<number | ''>('');
  const [currentBalance, setCurrentBalance] = useState<number | ''>('');
  const [reportOffice, setReportOffice] = useState<string>('');
  const [reportOfficeId, setReportOfficeId] = useState<string>('');

  // 拠点マスターIDおよび名称を特定するヘルパー（ID最優先・マスター名称変更耐性）
  const resolveOfficeInfo = (targetOfficeNameOrId?: string, fallbackId?: string) => {
    const raw = (targetOfficeNameOrId || reportOffice || currentUser.office || '').trim();
    const hintId = fallbackId || reportOfficeId;

    // 1. offices マスターからIDまたは名称で完全一致検索
    let matched = offices.find(o => (hintId && o.id === hintId) || o.id === raw || o.name === raw);
    if (!matched) {
      // 2. 部分一致検索
      matched = offices.find(o => raw && (o.name.includes(raw) || raw.includes(o.name)));
    }
    if (!matched && currentUser.office) {
      matched = offices.find(o => o.name === currentUser.office || o.id === currentUser.office);
    }
    
    return {
      id: matched?.id || hintId || undefined,
      name: matched?.name || raw || currentUser.office || '本社',
      code: matched?.code || undefined
    };
  };

  // 今日の日付 (YYYY/MM/DD)
  const getTodayFormatted = () => {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}/${mm}/${dd}`;
  };

  // 金銀日報のタイトル自動生成
  const getGoldSilverReportTitle = (officeName?: string) => {
    const off = officeName || reportOffice || currentUser.office || '本社';
    return `金銀日報-${off} (${getTodayFormatted()})`;
  };

  // 同一拠点の直近の金銀日報から「今回残高」を検索して「前回残高」として引き継ぐ
  // 【拠点ID照合】を最優先とし、マスター名称変更や異なるユーザー間でも確実に残高を継承
  const findLatestBalanceForOffice = (targetOfficeIdOrName?: string, explicitName?: string) => {
    if (!applications || applications.length === 0) return undefined;
    const currentOffice = resolveOfficeInfo(explicitName || targetOfficeIdOrName, targetOfficeIdOrName);

    const matched = applications.filter(a => {
      if (a.type !== 'gold_silver_daily_report') return false;
      if (a.status === 'draft' || a.status === 'rejected') return false;
      if (a.currentBalance === undefined || a.currentBalance === null) return false;

      // ① 【最優先】拠点マスターIDによる照合（マスター名称変更耐性・ユーザー不問）
      if (currentOffice.id) {
        // 保存済み a.officeId との完全一致
        if (a.officeId && String(a.officeId) === String(currentOffice.id)) return true;

        // 過去の申請で a.officeId が未保存の場合、過去の location / applicant.office / title から該当IDを逆引き照合
        const pastAppOffice = (a.location || a.applicant?.office || '').trim();
        const pastOfficeObj = offices.find(o => 
          (pastAppOffice && (o.name === pastAppOffice || o.id === pastAppOffice || o.code === pastAppOffice || o.name.includes(pastAppOffice) || pastAppOffice.includes(o.name))) ||
          (a.title && o.name && a.title.includes(o.name))
        );
        if (pastOfficeObj && String(pastOfficeObj.id) === String(currentOffice.id)) return true;
      }

      // ② 【後方互換】名称によるフォールバック照合（マスター未登録拠点等の場合）
      const offName = currentOffice.name.trim();
      const appOffice = (a.location || a.applicant?.office || '').trim();
      if (offName && appOffice && (appOffice === offName || appOffice.includes(offName) || offName.includes(appOffice))) return true;
      if (offName && a.title && a.title.includes(offName)) return true;
      if (!offName) return true;

      return false;
    });

    if (matched.length === 0) return undefined;
    // 作成日時が新しい順にソート (createdAt 降順)
    matched.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return matched[0].currentBalance;
  };

  // 購入申請用拡張ステート
  const [purchasePurpose, setPurchasePurpose] = useState('');
  const [purchaseTiming, setPurchaseTiming] = useState<'urgent' | 'by_date'>('urgent');
  const [purchaseDueDate, setPurchaseDueDate] = useState('');
  const [purchaseVendor, setPurchaseVendor] = useState('');
  const [purchaseMethod, setPurchaseMethod] = useState<'self' | 'delegate'>('self');
  const [purchaserDelegateUserId, setPurchaserDelegateUserId] = useState('');

  // 購入申請・補充申請用の明細リスト
  const [purchaseItems, setPurchaseItems] = useState<PurchaseOrderItem[]>([
    { itemName: '', quantity: 1, unitPrice: 0, amount: 0 }
  ]);

  // 承認フロー選択 ('manual' または 承認フローID)
  const [selectedFlowId, setSelectedFlowId] = useState<string>('manual');
  const [manualApproverId, setManualApproverId] = useState<string>('');
  // 未設定ステップの手動承認者オーバーライド (originalStepIndex -> userId)
  const [stepManualOverrides, setStepManualOverrides] = useState<Record<number, string>>({});
  // 全ステップがスキップされた場合のフォールバック手動承認者
  const [fallbackManualApproverId, setFallbackManualApproverId] = useState<string>('');

  // 添付ファイル関連ステート
  const [attachments, setAttachments] = useState<AttachmentFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processUploadedFiles = async (files: FileList | File[]) => {
    if (files && files.length > 0) {
      setIsUploading(true);
      try {
        const uploaded = await uploadMultipleFiles(files);
        setAttachments(prev => [...prev, ...uploaded]);
      } catch (err) {
        console.error(err);
      } finally {
        setIsUploading(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      await processUploadedFiles(e.target.files);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processUploadedFiles(e.dataTransfer.files);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments(attachments.filter(att => att.id !== id));
  };

  // モーダルが開いた瞬間または編集対象が変わった時のみ初期化を行い、
  // バックグラウンド同期（applications/offices/currentUserの更新など）による入力中フォームのリセットを防止
  const prevIsOpenRef = useRef(false);
  const prevInitialDataIdRef = useRef<string | undefined>(undefined);
  const prevInitialDataRef = useRef<WorkflowApplication | null | undefined>(undefined);

  // モーダルが開いたとき、initialData があればそのデータをセット、無ければデフォルト設定
  useEffect(() => {
    if (!isOpen) {
      prevIsOpenRef.current = false;
      prevInitialDataIdRef.current = undefined;
      prevInitialDataRef.current = undefined;
      return;
    }

    const isNewlyOpened = !prevIsOpenRef.current && isOpen;
    const initialDataChanged = initialData !== prevInitialDataRef.current && (
      initialData?.id !== prevInitialDataIdRef.current ||
      (!initialData && !!prevInitialDataRef.current) ||
      (!!initialData && !prevInitialDataRef.current)
    );

    // すでに開いており、かつ編集対象データも変化していない場合は、入力中データを保持するため再初期化しない
    if (!isNewlyOpened && !initialDataChanged) {
      return;
    }

    prevIsOpenRef.current = true;
    prevInitialDataIdRef.current = initialData?.id;
    prevInitialDataRef.current = initialData;

    if (isOpen) {
      if (initialData) {
        if (currentUser?.id && initialData.id) {
          markWorkflowAsRead(currentUser.id, initialData.id);
        }
        setType(initialData.type);
        setTitle(initialData.title);
        setDescription(initialData.description);
        setPreviousBalance(initialData.previousBalance !== undefined ? initialData.previousBalance : '');
        setCurrentBalance(initialData.currentBalance !== undefined ? initialData.currentBalance : '');
        const matchedInitOffice =
          resolveOffice(initialData.officeId || initialData.location || initialData.applicant?.officeId || initialData.applicant?.office || currentUser.officeId || currentUser.office, offices);
        const initOffId = initialData.officeId || matchedInitOffice?.id || '';
        const initOffName = matchedInitOffice?.name || initialData.location || initialData.applicant?.office || currentUser.office || '本社';
        setReportOfficeId(initOffId);
        setReportOffice(initOffName);
        setPurchasePurpose(initialData.purchasePurpose || '');
        setPurchaseTiming(initialData.purchaseTiming || 'urgent');
        setPurchaseDueDate(initialData.purchaseDueDate ? initialData.purchaseDueDate.substring(0, 10) : '');
        setPurchaseVendor(initialData.purchaseVendor || '');
        setPurchaseMethod(initialData.purchaseMethod || 'self');
        setPurchaserDelegateUserId(initialData.purchaserDelegateUserId || '');
        setAmount(initialData.amount !== undefined ? initialData.amount : '');
        setQuantity(initialData.quantity !== undefined ? initialData.quantity : '');
        setStartDate(initialData.startDate ? initialData.startDate.substring(0, 10) : '');
        setEndDate(initialData.endDate ? initialData.endDate.substring(0, 10) : '');
        setConstructionDate(initialData.constructionDate ? initialData.constructionDate.substring(0, 10) : '');
        setSelectedFlowId(initialData.flowId || 'manual');
        setAttachments(initialData.attachments || []);
        // 既存の手動オーバーライドを復元
        const restoredOverrides: Record<number, string> = {};
        if (initialData.flowId && Array.isArray(initialData.stepsConfig)) {
          const matchedFlow = approvalFlows.find(f => f.id === initialData.flowId);
          if (matchedFlow && Array.isArray(matchedFlow.steps)) {
            matchedFlow.steps.forEach((fStep, idx) => {
              const savedStep = initialData.stepsConfig?.find(
                s => s.approverType === fStep.approverType && (s.stepName === fStep.stepName || s.stepNumber === fStep.stepNumber)
              );
              if (savedStep?.manualApproverId) {
                restoredOverrides[idx] = savedStep.manualApproverId;
              }
            });
          }
        }
        setStepManualOverrides(restoredOverrides);
        setFallbackManualApproverId('');
        if (initialData.approver) {
          setManualApproverId(initialData.approver.id);
        }
        if (initialData.purchaseItems && initialData.purchaseItems.length > 0) {
          setPurchaseItems(initialData.purchaseItems);
        } else {
          setPurchaseItems([{ itemName: '', quantity: 1, unitPrice: 0, amount: 0 }]);
        }
      } else {
        const defaultType: ApplicationType = initialType || 'purchase_order';
        const userOfficeObj =
          resolveOffice(currentUser.officeId || currentUser.office || currentUser.department, offices) ||
          offices.find(o => o.name && currentUser.department && currentUser.department.includes(o.name));
        const initialOfficeId = userOfficeObj?.id || currentUser.officeId || (offices.length > 0 ? offices[0].id : '');
        const initialOfficeName = userOfficeObj?.name || currentUser.office || (offices.length > 0 ? offices[0].name : '本社');
        setReportOfficeId(initialOfficeId);
        setReportOffice(initialOfficeName);
        setType(defaultType);
        setStepManualOverrides({});
        setFallbackManualApproverId('');
        
        if (defaultType === 'gold_silver_daily_report') {
          setTitle(initialTitle || getGoldSilverReportTitle(initialOfficeName));
          const latestPrev = findLatestBalanceForOffice(initialOfficeId, initialOfficeName);
          setPreviousBalance(latestPrev !== undefined ? latestPrev : '');
          setCurrentBalance('');
        } else {
          setTitle(initialTitle || '');
          setPreviousBalance('');
          setCurrentBalance('');
        }

        setDescription(initialDescription || '');
        setPurchasePurpose('');
        setPurchaseTiming('urgent');
        setPurchaseDueDate('');
        setPurchaseVendor('');
        setPurchaseMethod('self');
        setPurchaserDelegateUserId('');
        setAmount('');
        setAttachments([]);
        setQuantity('');
        setStartDate('');
        setEndDate('');
        setConstructionDate('');
        setPurchaseItems([{ itemName: '', quantity: 1, unitPrice: 0, amount: 0 }]);

        if (approvalFlows.length > 0) {
          const matched = findBestMatchingApprovalFlow(approvalFlows, defaultType, initialOfficeId, offices);
          if (matched) {
            setSelectedFlowId(matched.id);
          } else {
            setSelectedFlowId('manual');
          }
        } else {
          setSelectedFlowId('manual');
        }

        // 直属上長を手動初期値に
        if (currentUser.supervisorId && allUsers.some(u => u.id === currentUser.supervisorId)) {
          setManualApproverId(currentUser.supervisorId);
        } else {
          const fallbackUser = allUsers.find(u => u.id !== currentUser.id);
          setManualApproverId(fallbackUser ? fallbackUser.id : '');
        }
      }
    }
  }, [isOpen, initialData, initialType, initialTitle, initialDescription, applications, offices, currentUser]);

  // 明細行の更新
  const handlePurchaseItemChange = (
    index: number,
    field: keyof PurchaseOrderItem,
    value: string | number
  ) => {
    const updated = [...purchaseItems];
    const targetItem = { ...updated[index] };

    if (field === 'itemName') {
      const nameVal = String(value);
      targetItem.itemName = nameVal;
      // 購入申請 (purchase_request) の場合は品名マスターとの自動連動を行わず、完全手入力とする
      if (type !== 'purchase_request') {
        const matchedMaster = itemMasters.find(m => m.name === nameVal);
        if (matchedMaster) {
          if (matchedMaster.code) {
            targetItem.itemCode = matchedMaster.code;
          }
          const masterPrice = matchedMaster.defaultUnitPrice ?? matchedMaster.unitPrice;
          if (masterPrice !== undefined && masterPrice !== null) {
            targetItem.unitPrice = Number(masterPrice);
            targetItem.amount = (Number(targetItem.quantity) || 1) * Number(masterPrice);
          } else {
            const p = Number(targetItem.unitPrice) || 0;
            targetItem.amount = (Number(targetItem.quantity) || 0) * p;
          }
        } else {
          const p = Number(targetItem.unitPrice) || 0;
          targetItem.amount = (Number(targetItem.quantity) || 0) * p;
        }
      } else {
        const p = Number(targetItem.unitPrice) || 0;
        targetItem.amount = (Number(targetItem.quantity) || 0) * p;
      }
    } else if (field === 'itemCode') {
      const codeVal = String(value);
      targetItem.itemCode = codeVal;
      if (type !== 'purchase_request' && codeVal.trim()) {
        const matchedByCode = itemMasters.find(m => m.code && m.code.toLowerCase() === codeVal.trim().toLowerCase());
        if (matchedByCode && !targetItem.itemName) {
          targetItem.itemName = matchedByCode.name;
          const masterPrice = matchedByCode.defaultUnitPrice ?? matchedByCode.unitPrice;
          if (masterPrice !== undefined && masterPrice !== null) {
            targetItem.unitPrice = Number(masterPrice);
            targetItem.amount = (Number(targetItem.quantity) || 1) * Number(masterPrice);
          }
        }
      }
    } else if (field === 'quantity') {
      if (value === '') {
        (targetItem as any).quantity = '';
        targetItem.amount = 0;
      } else {
        const qtyNum = Math.max(0, Number(value));
        targetItem.quantity = qtyNum;
        const p = Number(targetItem.unitPrice) || 0;
        targetItem.amount = qtyNum * p;
      }
    } else if (field === 'unitPrice') {
      if (value === '') {
        (targetItem as any).unitPrice = '';
        targetItem.amount = 0;
      } else {
        const priceNum = Math.max(0, Number(value));
        targetItem.unitPrice = priceNum;
        const q = Number(targetItem.quantity) || 0;
        targetItem.amount = q * priceNum;
      }
    } else if (field === 'note') {
      targetItem.note = String(value);
    }

    updated[index] = targetItem;
    setPurchaseItems(updated);
  };

  // 明細行の追加
  const addPurchaseItem = () => {
    setPurchaseItems([
      ...purchaseItems,
      { itemName: '', quantity: 1, unitPrice: 0, amount: 0 }
    ]);
  };

  // 明細行の削除
  const removePurchaseItem = (index: number) => {
    if (purchaseItems.length <= 1) return;
    setPurchaseItems(purchaseItems.filter((_, i) => i !== index));
  };

  // 品名ピッカーからの単一選択（該当行へ品番・品名・単価を反映）
  const handleSelectSingleItemFromPicker = (selected: ItemMaster) => {
    if (!itemPickerState || itemPickerState.mode !== 'single') return;
    const idx = itemPickerState.rowIndex;
    setPurchaseItems((prev) => {
      const updated = [...prev];
      const current = updated[idx] || { itemName: '', quantity: 1, unitPrice: 0, amount: 0 };
      const qty = Number(current.quantity) > 0 ? Number(current.quantity) : 1;
      const masterPrice = selected.defaultUnitPrice ?? selected.unitPrice;
      const price =
        masterPrice !== undefined && masterPrice !== null ? Number(masterPrice) : Number(current.unitPrice) || 0;
      updated[idx] = {
        ...current,
        itemCode: selected.code || current.itemCode || '',
        itemName: selected.name,
        quantity: qty,
        unitPrice: price,
        amount: qty * price,
      };
      return updated;
    });
  };

  // 品名ピッカーからの複数追加（空行のみの場合は置換、それ以外は末尾追加）
  const handleSelectMultipleItemsFromPicker = (selectedList: ItemMaster[]) => {
    if (selectedList.length === 0) return;
    const mapped: PurchaseOrderItem[] = selectedList.map((m) => {
      const masterPrice = m.defaultUnitPrice ?? m.unitPrice;
      const price = masterPrice !== undefined && masterPrice !== null ? Number(masterPrice) : 0;
      return {
        itemCode: m.code || '',
        itemName: m.name,
        quantity: 1,
        unitPrice: price,
        amount: price,
        note: '',
      };
    });
    setPurchaseItems((prev) => {
      const isOnlySingleBlankRow =
        prev.length === 1 &&
        !(prev[0].itemName || '').trim() &&
        !(prev[0].itemCode || '').trim();
      return isOnlySingleBlankRow ? mapped : [...prev, ...mapped];
    });
  };

  // 明細の小計合計計算
  const totalPurchaseAmount = purchaseItems.reduce((sum, item) => sum + (item.amount || 0), 0);

  // 対象拠点変更ハンドラー（拠点×種別で承認フロー自動切替・金銀日報残高自動引継）
  const handleTargetOfficeChange = (selectedId: string) => {
    const targetOffice = offices.find(o => o.id === selectedId);
    const newName = targetOffice?.name || reportOffice;
    setReportOfficeId(selectedId);
    setReportOffice(newName);
    setStepManualOverrides({});

    if (type === 'gold_silver_daily_report') {
      if (!initialData || title.startsWith('金銀日報-')) {
        setTitle(getGoldSilverReportTitle(newName));
      }
      const latest = findLatestBalanceForOffice(selectedId, newName);
      setPreviousBalance(latest !== undefined ? latest : '');
    }

    if (!initialData && approvalFlows.length > 0) {
      const matched = findBestMatchingApprovalFlow(approvalFlows, type, selectedId, offices);
      if (matched) {
        setSelectedFlowId(matched.id);
      }
    }
  };

  // 申請種別変更ハンドラー（対象拠点×申請種別で対応するフローを自動マッチング）
  const handleTypeChange = (newType: ApplicationType) => {
    setType(newType);
    let effectiveOfficeId = reportOfficeId;
    if (!initialData) {
      if (newType === 'gold_silver_daily_report') {
        const userOffObj =
          resolveOffice(reportOfficeId || reportOffice || currentUser.officeId || currentUser.office, offices);
        const offId = reportOfficeId || userOffObj?.id || (offices.length > 0 ? offices[0].id : '');
        const offName = userOffObj?.name || reportOffice || currentUser.office || (offices.length > 0 ? offices[0].name : '本社');
        effectiveOfficeId = offId;
        setReportOfficeId(offId);
        setReportOffice(offName);
        setTitle(getGoldSilverReportTitle(offName));
        const latestPrev = findLatestBalanceForOffice(offId, offName);
        setPreviousBalance(latestPrev !== undefined ? latestPrev : '');
      } else if (title.startsWith('金銀日報-')) {
        setTitle('');
      }
    }
    if (!initialData && approvalFlows.length > 0) {
      const matched = findBestMatchingApprovalFlow(approvalFlows, newType, effectiveOfficeId, offices);
      if (matched) {
        setSelectedFlowId(matched.id);
        setStepManualOverrides({});
      }
    }
  };

  if (!isOpen) return null;

  const applicantUser = initialData?.applicant || currentUser;
  const applicantOwnOffice = resolveOffice(applicantUser.officeId || applicantUser.office || applicantUser.department, offices);
  const isOwnOfficeSelected = !reportOfficeId || (applicantOwnOffice ? applicantOwnOffice.id === reportOfficeId : true);

  // 現在選択中の承認フロー設定を取得し、拠点ロール・未設定・自己承認スキップ・重複スキップを評価
  const currentFlow = approvalFlows.find(f => f.id === selectedFlowId);
  const routePreview = currentFlow
    ? buildApprovalRoutePreview(
        applicantUser,
        currentFlow.steps,
        allUsers,
        {
          offices,
          applicationOfficeId: reportOfficeId,
          applicationLocation: reportOffice,
        },
        stepManualOverrides
      )
    : null;
  const activeStepsConfig = routePreview ? routePreview.effectiveSteps : [];
  const firstActiveItem = routePreview?.previewItems.find(item => item.skipReason === null && !item.isUnresolved && item.user);

  const handleSaveDraft = () => {
    const draftTitle = (title || '').trim() || (type === 'gold_silver_daily_report' ? getGoldSilverReportTitle(reportOffice) : '(無題の下書き)');

    let initialApprover: User | undefined;
    let stepsConfig: ApprovalStepConfig[] | undefined;
    let flowName: string | undefined;

    if (selectedFlowId !== 'manual' && currentFlow && routePreview) {
      flowName = currentFlow.name;
      if (routePreview.allStepsSkipped && fallbackManualApproverId) {
        const fbUser = allUsers.find(u => u.id === fallbackManualApproverId);
        initialApprover = fbUser;
        stepsConfig = fbUser
          ? [{
              stepNumber: 1,
              approverType: 'specific_user',
              specificUserId: fbUser.id,
              manualApproverId: fbUser.id,
              resolvedApproverId: fbUser.id,
              stepName: '手動承認者指定',
            }]
          : [];
      } else {
        stepsConfig = activeStepsConfig;
        initialApprover = firstActiveItem?.user || undefined;
      }
    } else {
      initialApprover = allUsers.find(u => u.id === manualApproverId);
      flowName = '個別承認（1段階）';
      stepsConfig = [
        {
          stepNumber: 1,
          approverType: 'specific_user',
          specificUserId: initialApprover?.id,
          stepName: '承認確認'
        }
      ];
    }

    if (!initialApprover) {
      initialApprover = currentUser.supervisorId 
        ? allUsers.find(u => u.id === currentUser.supervisorId) 
        : currentUser;
    }

    const isItemType = type === 'purchase_order' || type === 'purchase_request' || type === 'inventory_issue';
    const isGoldSilver = type === 'gold_silver_daily_report';

    const sanitizedPurchaseItems = isItemType
      ? purchaseItems.map(pi => {
          const matchedMaster = itemMasters.find(m => m.name === pi.itemName);
          const qty = Math.max(1, Number(pi.quantity) || 1);
          const price = Math.max(0, Number(pi.unitPrice) || 0);
          return {
            ...pi,
            itemCode: pi.itemCode || matchedMaster?.code || undefined,
            quantity: qty,
            unitPrice: price,
            amount: qty * price
          };
        })
      : undefined;

    const finalAmount = isItemType 
      ? (sanitizedPurchaseItems?.reduce((sum, item) => sum + item.amount, 0) ?? totalPurchaseAmount)
      : isGoldSilver
        ? (currentBalance !== '' ? Number(currentBalance) : undefined)
        : (amount !== '' ? Number(amount) : undefined);

    const resolvedOff = resolveOfficeInfo(reportOffice, reportOfficeId);

    onSave({
      id: initialData?.id,
      type,
      title: draftTitle,
      description,
      status: 'draft',
      amount: finalAmount,
      previousBalance: isGoldSilver ? (previousBalance !== '' ? Number(previousBalance) : undefined) : undefined,
      currentBalance: isGoldSilver ? (currentBalance !== '' ? Number(currentBalance) : undefined) : undefined,
      location: resolvedOff.name || reportOffice || currentUser.office || undefined,
      officeId: resolvedOff.id || reportOfficeId || undefined,
      purchasePurpose: type === 'purchase_request' ? purchasePurpose : undefined,
      purchaseTiming: type === 'purchase_request' ? purchaseTiming : undefined,
      purchaseDueDate: (type === 'purchase_request' && purchaseTiming === 'by_date' && purchaseDueDate) ? purchaseDueDate : undefined,
      purchaseVendor: type === 'purchase_request' ? purchaseVendor : undefined,
      purchaseMethod: type === 'purchase_request' ? purchaseMethod : undefined,
      purchaserDelegateUserId: (type === 'purchase_request' && purchaseMethod === 'delegate' && purchaserDelegateUserId) ? purchaserDelegateUserId : undefined,
      purchaserDelegateUser: (type === 'purchase_request' && purchaseMethod === 'delegate' && purchaserDelegateUserId) ? allUsers.find(u => u.id === purchaserDelegateUserId) : undefined,
      quantity: quantity !== '' ? Number(quantity) : undefined,
      startDate: startDate ? new Date(startDate).toISOString() : undefined,
      endDate: endDate ? new Date(endDate).toISOString() : undefined,
      constructionDate: type === 'purchase_order' && constructionDate ? constructionDate : undefined,
      purchaseItems: sanitizedPurchaseItems,
      applicant: initialData?.applicant || currentUser,
      approver: initialApprover!,
      flowId: selectedFlowId !== 'manual' ? selectedFlowId : undefined,
      flowName: flowName,
      stepsConfig: stepsConfig,
      attachments: attachments
    });

    setConfirmModal({
      isOpen: true,
      title: '下書き保存',
      message: '申請を「下書き」として保存しました。',
      type: 'success',
      confirmText: '閉じる',
      onConfirm: () => {
        onClose();
      }
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title) return;
    if (type === 'purchase_request' && !purchasePurpose) return;
    if (type === 'business_trip' && !description) return;
    if (type === 'gold_silver_daily_report') {
      if (previousBalance === '') {
        setConfirmModal({
          isOpen: true,
          title: '前回残高の入力',
          message: '前回残高を入力してください（0円の場合は「0」と入力してください）。',
          type: 'warning',
          confirmText: '確認',
        });
        return;
      }
      if (currentBalance === '') {
        setConfirmModal({
          isOpen: true,
          title: '今回残高の入力',
          message: '今回残高を入力してください（0円の場合は「0」と入力してください）。',
          type: 'warning',
          confirmText: '確認',
        });
        return;
      }
    }
    if (type === 'purchase_request' && purchaseMethod === 'delegate' && !purchaserDelegateUserId) {
      setConfirmModal({
        isOpen: true,
        title: '購入依頼先の指定',
        message: '購入を依頼する担当者を選択してください。',
        type: 'warning',
        confirmText: '確認',
      });
      return;
    }

    let initialApprover: User | undefined;
    let stepsConfig: ApprovalStepConfig[] | undefined;
    let flowName: string | undefined;

    if (selectedFlowId !== 'manual' && currentFlow && routePreview) {
      if (routePreview.hasUnresolved) {
        setConfirmModal({
          isOpen: true,
          title: '承認者の手動指定が必要です',
          message: '担当者が未設定の承認ステップがあります。承認ルート内の「未設定」ステップで承認者を手動選択してから提出してください。',
          type: 'warning',
          confirmText: '確認',
        });
        return;
      }

      if (routePreview.allStepsSkipped) {
        const fbUser = allUsers.find(u => u.id === fallbackManualApproverId && u.id !== applicantUser.id);
        if (!fbUser) {
          setConfirmModal({
            isOpen: true,
            title: '承認者の手動指定が必要です',
            message: '申請者本人の自動スキップにより有効な承認者が0名となっています。承認ルート欄から承認者を手動選択してください。',
            type: 'warning',
            confirmText: '確認',
          });
          return;
        }
        flowName = `${currentFlow.name}（手動承認者指定）`;
        initialApprover = fbUser;
        stepsConfig = [
          {
            stepNumber: 1,
            approverType: 'specific_user',
            specificUserId: fbUser.id,
            manualApproverId: fbUser.id,
            resolvedApproverId: fbUser.id,
            stepName: '手動承認者指定',
          },
        ];
      } else {
        flowName = currentFlow.name;
        stepsConfig = activeStepsConfig;
        initialApprover = firstActiveItem?.user || undefined;
      }
    } else {
      initialApprover = allUsers.find(u => u.id === manualApproverId);
      if (!initialApprover) {
        setConfirmModal({
          isOpen: true,
          title: '承認者の選択',
          message: '承認者を選択してください。',
          type: 'warning',
          confirmText: '確認',
        });
        return;
      }
      flowName = '個別承認（1段階）';
      stepsConfig = [
        {
          stepNumber: 1,
          approverType: 'specific_user',
          specificUserId: initialApprover.id,
          resolvedApproverId: initialApprover.id,
          stepName: '承認確認'
        }
      ];
    }

    if (!initialApprover) return;

    // 発注申請・購入申請・補充申請の場合は明細の合計額を amount に設定し、purchaseItems を格納
    const isItemType = type === 'purchase_order' || type === 'purchase_request' || type === 'inventory_issue';
    const isGoldSilver = type === 'gold_silver_daily_report';

    const sanitizedPurchaseItems = isItemType
      ? purchaseItems.map(pi => {
          const matchedMaster = itemMasters.find(m => m.name === pi.itemName);
          const qty = Math.max(1, Number(pi.quantity) || 1);
          const price = Math.max(0, Number(pi.unitPrice) || 0);
          return {
            ...pi,
            itemCode: pi.itemCode || matchedMaster?.code || undefined,
            quantity: qty,
            unitPrice: price,
            amount: qty * price
          };
        })
      : undefined;

    const finalAmount = isItemType 
      ? (sanitizedPurchaseItems?.reduce((sum, item) => sum + item.amount, 0) ?? totalPurchaseAmount)
      : isGoldSilver
        ? Number(currentBalance)
        : (amount !== '' ? Number(amount) : undefined);

    const resolvedOff = resolveOfficeInfo(reportOffice, reportOfficeId);

    onSave({
      id: initialData?.id,
      type,
      title,
      description: type === 'purchase_request' ? (purchasePurpose || description) : description,
      status: 'pending',
      amount: finalAmount,
      previousBalance: isGoldSilver ? Number(previousBalance) : undefined,
      currentBalance: isGoldSilver ? Number(currentBalance) : undefined,
      location: resolvedOff.name || reportOffice || currentUser.office || undefined,
      officeId: resolvedOff.id || reportOfficeId || undefined,
      purchasePurpose: type === 'purchase_request' ? purchasePurpose : undefined,
      purchaseTiming: type === 'purchase_request' ? purchaseTiming : undefined,
      purchaseDueDate: (type === 'purchase_request' && purchaseTiming === 'by_date' && purchaseDueDate) ? purchaseDueDate : undefined,
      purchaseVendor: type === 'purchase_request' ? purchaseVendor : undefined,
      purchaseMethod: type === 'purchase_request' ? purchaseMethod : undefined,
      purchaserDelegateUserId: (type === 'purchase_request' && purchaseMethod === 'delegate' && purchaserDelegateUserId) ? purchaserDelegateUserId : undefined,
      purchaserDelegateUser: (type === 'purchase_request' && purchaseMethod === 'delegate' && purchaserDelegateUserId) ? allUsers.find(u => u.id === purchaserDelegateUserId) : undefined,
      quantity: quantity !== '' ? Number(quantity) : undefined,
      startDate: startDate ? new Date(startDate).toISOString() : undefined,
      endDate: endDate ? new Date(endDate).toISOString() : undefined,
      constructionDate: type === 'purchase_order' && constructionDate ? constructionDate : undefined,
      purchaseItems: sanitizedPurchaseItems,
      applicant: initialData?.applicant || currentUser,
      approver: initialApprover,
      flowId: selectedFlowId !== 'manual' ? selectedFlowId : undefined,
      flowName: flowName,
      stepsConfig: stepsConfig,
      attachments: attachments
    });

    onClose();
    // Reset form
    setType('purchase_order');
    setTitle('');
    setDescription('');
    setPurchasePurpose('');
    setPurchaseTiming('urgent');
    setPurchaseDueDate('');
    setPurchaseVendor('');
    setPurchaseMethod('self');
    setPurchaserDelegateUserId('');
    setAmount('');
    setAttachments([]);
    setQuantity('');
    setStartDate('');
    setEndDate('');
    setPurchaseItems([{ itemName: '', quantity: 1, unitPrice: 0, amount: 0 }]);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-900/40 flex items-center justify-center z-50 p-4 backdrop-blur-sm"
    >
      {/* 品名マスタのサジェストリスト */}
      <datalist id="item-master-list">
        {itemMasters.map(m => {
          const p = m.defaultUnitPrice ?? m.unitPrice;
          const clsLabel = m.classificationName || m.category;
          const metaParts = [
            m.code ? `品番:${m.code}` : '',
            clsLabel || '',
            m.itemCategoryName || '',
            m.makerName || '',
            p !== undefined && p !== null ? `¥${Number(p).toLocaleString()}` : '',
          ].filter(Boolean);
          return (
            <option key={m.id} value={m.name}>
              {metaParts.join(' / ')}
            </option>
          );
        })}
      </datalist>

      <div
        onClick={e => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto ring-1 ring-slate-900/5 my-4"
      >
        <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50">
          <div>
            <h2 className="text-lg font-bold text-slate-800">
              {initialData ? '申請内容の編集・再申請' : '新規申請'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              申請者: <span className="font-bold text-slate-700">{initialData?.applicant.name || currentUser.name}</span> ({currentUser.office || ''} / {currentUser.division || ''})
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 rounded-full transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} autoComplete="off" className="p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">申請種別</label>
              <select
                value={type}
                onChange={e => handleTypeChange(e.target.value as ApplicationType)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-medium text-slate-800 transition-colors cursor-pointer"
              >
                {(Object.keys(typeLabels) as ApplicationType[]).map(key => (
                  <option key={key} value={key}>
                    {typeLabels[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-sky-600" />
                  <span>対象拠点</span>
                </span>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                  isOwnOfficeSelected
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-sky-50 text-sky-700 border-sky-200'
                }`}>
                  {isOwnOfficeSelected ? '自拠点' : '他拠点を選択中'}
                </span>
              </label>
              {offices.length > 0 ? (
                <select
                  value={reportOfficeId || (offices.find(o => o.name === reportOffice)?.id || '')}
                  onChange={e => handleTargetOfficeChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white font-medium text-slate-800 transition-colors cursor-pointer"
                >
                  {offices.map(off => {
                    const isOwn = applicantOwnOffice?.id === off.id;
                    return (
                      <option key={off.id} value={off.id}>
                        {off.name}{isOwn ? '（自拠点）' : ''}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-700">
                  {reportOffice || currentUser.office || '本社'}
                </div>
              )}
            </div>
          </div>

          {/* タイトル / 現場名 */}
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
              {(type === 'purchase_order' || type === 'inventory_issue') ? (
                <>
                  <Building2 className="w-4 h-4 text-indigo-600" />
                  <span>現場名 <span className="text-rose-500">*</span></span>
                </>
              ) : type === 'purchase_request' ? (
                <>
                  <ShoppingBag className="w-4 h-4 text-indigo-600" />
                  <span>タイトル・購入品概要 <span className="text-rose-500">*</span></span>
                </>
              ) : type === 'gold_silver_daily_report' ? (
                <>
                  <Coins className="w-4 h-4 text-amber-600" />
                  <span>申請タイトル <span className="text-rose-500">*</span></span>
                </>
              ) : (
                <span>タイトル <span className="text-rose-500">*</span></span>
              )}
            </label>
            <input
              type="text"
              required
              autoComplete="off"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-medium text-slate-800 transition-colors"
              placeholder={
                (type === 'purchase_order' || type === 'inventory_issue')
                  ? '例: 名駅一丁目ビル新築工事現場' 
                  : type === 'purchase_request'
                    ? '例: 4K 27インチモニター・開発備品購入'
                    : type === 'gold_silver_daily_report'
                      ? `金銀日報-${currentUser.office || '本社'} (${getTodayFormatted()})`
                      : '例: 関西営業所出張（顧客訪問）'
              }
            />
            {(type === 'purchase_order' || type === 'inventory_issue') && (
              <p className="text-[11px] text-slate-500 mt-1">※対象となる現場名や工事名を入力してください。</p>
            )}
            {type === 'gold_silver_daily_report' && (
              <p className="text-[11px] text-amber-700 mt-1 font-medium">※「金銀日報-拠点 (YYYY/MM/DD)」の形式で自動設定されています。必要に応じて変更も可能です。</p>
            )}
          </div>

          {/* 発注申請 専用フィールド (工事予定日・備考) */}
          {type === 'purchase_order' && (
            <div className="space-y-4 pt-1">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-indigo-600" />
                  <span>工事予定日</span>
                </label>
                <input
                  type="date"
                  autoComplete="off"
                  value={constructionDate}
                  onChange={e => setConstructionDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs font-semibold text-slate-800"
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5">
                  発注備考・特記事項
                </label>
                <textarea
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs leading-relaxed resize-none h-20"
                  placeholder="現場への配送指定、納期、特記事項など..."
                />
              </div>
            </div>
          )}

          {/* 補充申請 専用備考 */}
          {type === 'inventory_issue' && (
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">
                補充理由・現場備考
              </label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs leading-relaxed resize-none h-20"
                placeholder="補充が必要な理由、現場への持ち込み希望日など..."
              />
            </div>
          )}

          {/* 購入申請 専用フィールド群 */}
          {type === 'purchase_request' && (
            <div className="space-y-4 pt-1">
              {/* 購入目的 */}
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-indigo-600" />
                  <span>購入目的 <span className="text-rose-500">*</span></span>
                </label>
                <textarea
                  required
                  value={purchasePurpose}
                  onChange={e => setPurchasePurpose(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs leading-relaxed resize-none h-20"
                  placeholder="例: 業務効率化および開発環境の整備のため、高解像度モニターと周辺機器を導入したく申請いたします。"
                />
              </div>

              {/* 購入時期 (至急 / 期日指定) */}
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-indigo-600" />
                  <span>購入時期 <span className="text-rose-500">*</span></span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPurchaseTiming('urgent')}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      purchaseTiming === 'urgent'
                        ? 'border-rose-300 bg-rose-50/80 ring-2 ring-rose-200 text-rose-900 font-bold'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 text-slate-700 font-medium'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      purchaseTiming === 'urgent' ? 'bg-rose-500 text-white' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <Zap className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold">至急</div>
                      <div className="text-[10px] text-slate-500">直ちに手配・購入が必要</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPurchaseTiming('by_date')}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      purchaseTiming === 'by_date'
                        ? 'border-indigo-300 bg-indigo-50/80 ring-2 ring-indigo-200 text-indigo-900 font-bold'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 text-slate-700 font-medium'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      purchaseTiming === 'by_date' ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold">期日指定</div>
                      <div className="text-[10px] text-slate-500">◯日までに必要</div>
                    </div>
                  </button>
                </div>

                {purchaseTiming === 'by_date' && (
                  <div className="mt-2.5 p-3 bg-indigo-50/50 border border-indigo-100 rounded-xl space-y-1">
                    <label className="block text-[11px] font-bold text-indigo-900">
                      必要期日（◯日までに必要） <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={purchaseDueDate}
                      onChange={e => setPurchaseDueDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {/* 購入元 */}
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Store className="w-4 h-4 text-indigo-600" />
                  <span>購入元 <span className="text-slate-400 font-normal">(店舗・ECサイト・取引先名)</span></span>
                </label>
                <input
                  type="text"
                  value={purchaseVendor}
                  onChange={e => setPurchaseVendor(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-medium text-slate-800 transition-colors"
                  placeholder="例: Amazon, アスクル, モノタロウ, 〇〇商事など"
                />
              </div>

              {/* 購入方法 (自分で購入 / ◯さんに購入を依頼) */}
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-indigo-600" />
                  <span>購入方法 <span className="text-rose-500">*</span></span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPurchaseMethod('self')}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      purchaseMethod === 'self'
                        ? 'border-emerald-300 bg-emerald-50/80 ring-2 ring-emerald-200 text-emerald-900 font-bold'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 text-slate-700 font-medium'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      purchaseMethod === 'self' ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <CreditCard className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold">自分で購入</div>
                      <div className="text-[10px] text-slate-500">立替精算 / 自社カード等</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPurchaseMethod('delegate')}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      purchaseMethod === 'delegate'
                        ? 'border-indigo-300 bg-indigo-50/80 ring-2 ring-indigo-200 text-indigo-900 font-bold'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 text-slate-700 font-medium'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      purchaseMethod === 'delegate' ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'
                    }`}>
                      <UserPlus className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold">◯さんに購入を依頼</div>
                      <div className="text-[10px] text-slate-500">決裁後、担当者へ発注依頼</div>
                    </div>
                  </button>
                </div>

                {/* 依頼先ユーザー選択 */}
                {purchaseMethod === 'delegate' && (
                  <div className="mt-2.5 p-3.5 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-2">
                    <label className="block text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-indigo-600" />
                      <span>購入を依頼する担当者 <span className="text-rose-500">*</span></span>
                    </label>
                    <select
                      required
                      value={purchaserDelegateUserId}
                      onChange={e => setPurchaserDelegateUserId(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none cursor-pointer"
                    >
                      <option value="">-- 購入依頼先を選択してください (総務・購買担当など) --</option>
                      {allUsers
                        .filter(u => u.id !== currentUser.id)
                        .map(u => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({u.office || ''} / {u.division || ''} / {u.position || ''})
                          </option>
                        ))}
                    </select>
                    <div className="flex items-start gap-1.5 text-[11px] text-indigo-800 bg-white/80 p-2 rounded-lg border border-indigo-100">
                      <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
                      <span>
                        ※決裁（最終承認）が完了した時点で、指定された担当者様へ自動的に<strong>「購入手続き依頼」</strong>のプッシュ通知およびメールが送信されます。
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 金銀日報 専用フィールド (前回残高・今回残高・拠点表示) */}
          {type === 'gold_silver_daily_report' && (
            <div className="p-4 bg-gradient-to-br from-amber-50/90 to-yellow-50/60 border border-amber-200/90 rounded-2xl space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-amber-200/70 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-amber-500 text-white rounded-lg shadow-xs">
                    <Coins className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-amber-950">金銀日報 保管残高入力</h4>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[11px] text-amber-800 font-bold flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-amber-700" />
                        対象拠点:
                      </span>
                      {offices.length > 0 ? (
                        <select
                          value={reportOfficeId || (offices.find(o => o.name === reportOffice)?.id || '')}
                          onChange={(e) => handleTargetOfficeChange(e.target.value)}
                          className="text-xs font-extrabold text-amber-950 bg-white border border-amber-300 rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer shadow-2xs"
                        >
                          {offices.map((off) => (
                            <option key={off.id} value={off.id}>
                              {off.name} {off.code ? `(${off.code})` : ''}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs font-bold underline text-amber-950">{reportOffice || currentUser.office || '本社'}</span>
                      )}
                    </div>
                  </div>
                </div>
                {findLatestBalanceForOffice(reportOfficeId, reportOffice) !== undefined && (
                  <span className="text-[10px] font-bold text-amber-900 bg-amber-100/90 px-2.5 py-1 rounded-md border border-amber-300 self-start sm:self-center">
                    同拠点の直近残高を自動引継 (前回: ¥{Number(findLatestBalanceForOffice(reportOfficeId, reportOffice)).toLocaleString()})
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 前回残高 */}
                <div>
                  <label className="block text-xs font-bold text-amber-950 mb-1.5 flex items-center justify-between">
                    <span>前回残高 (円) <span className="text-rose-500">*</span></span>
                    <span className="text-[10px] font-medium text-amber-700">※0円入力可</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-amber-700">¥</span>
                    <input
                      type="number"
                      required
                      value={previousBalance}
                      onChange={e => setPreviousBalance(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full pl-8 pr-3.5 py-2.5 bg-white border border-amber-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm font-extrabold text-slate-900"
                      placeholder="0"
                    />
                  </div>
                  <p className="text-[10px] text-amber-800 mt-1">※同拠点の直近の金銀日報「今回残高」が自動セットされます（手動変更可能）。</p>
                </div>

                {/* 今回残高 */}
                <div>
                  <label className="block text-xs font-bold text-amber-950 mb-1.5 flex items-center justify-between">
                    <span>今回残高 (円) <span className="text-rose-500">*</span></span>
                    <span className="text-[10px] font-medium text-amber-700">※0円入力可</span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-amber-700">¥</span>
                    <input
                      type="number"
                      required
                      value={currentBalance}
                      onChange={e => setCurrentBalance(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full pl-8 pr-3.5 py-2.5 bg-white border border-amber-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm font-extrabold text-slate-900"
                      placeholder="0"
                    />
                  </div>
                  <p className="text-[10px] text-amber-800 mt-1">※本日締め時点での金銀の保管残高を入力してください。</p>
                </div>
              </div>

              {/* 残高の増減プレビュー */}
              {previousBalance !== '' && currentBalance !== '' && (() => {
                const diff = Number(currentBalance) - Number(previousBalance);
                return (
                  <div className="p-3 bg-white/90 rounded-xl border border-amber-200/80 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700">残高の受払・増減差額:</span>
                    <span className={`font-black text-sm ${diff > 0 ? 'text-emerald-600' : diff < 0 ? 'text-rose-600' : 'text-slate-600'}`}>
                      {diff > 0 ? `+¥${diff.toLocaleString()}` : diff < 0 ? `-¥${Math.abs(diff).toLocaleString()}` : '±¥0 (増減なし)'}
                    </span>
                  </div>
                );
              })()}
            </div>
          )}

          {/* 金銀日報 詳細説明 */}
          {type === 'gold_silver_daily_report' && (
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">
                詳細説明・受払内訳・特記事項 <span className="text-slate-400 font-normal">(任意)</span>
              </label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white text-xs leading-relaxed resize-none h-20"
                placeholder="本日分の受払内訳、出納理由、保管状態の特記事項、異常の有無など..."
              />
            </div>
          )}

          {/* 出張申請・その他の詳細説明 */}
          {(type === 'business_trip' || type === 'other') && (
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1.5">
                詳細説明 <span className="text-rose-500">*</span>
              </label>
              <textarea
                required
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs leading-relaxed resize-none h-20"
                placeholder="申請の目的、背景、具体的な依頼事項..."
              />
            </div>
          )}

          {/* 添付ファイル設定 (共通) */}
          <div className="pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Paperclip className="w-4 h-4 text-indigo-500" />
                <span>添付ファイル（領収書・図面・見積書等）</span>
              </label>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>追加</span>
              </button>
            </div>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              multiple
              className="hidden"
            />

            {/* D&D ドロップエリア */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => !isUploading && fileInputRef.current?.click()}
              className={`p-3.5 border-2 border-dashed rounded-xl text-center cursor-pointer transition-all ${
                isDraggingOver
                  ? 'border-indigo-500 bg-indigo-50/90 ring-2 ring-indigo-300'
                  : 'border-slate-200 hover:border-indigo-300 bg-slate-50/50 hover:bg-slate-50'
              }`}
            >
              {isDraggingOver ? (
                <div className="flex items-center justify-center gap-2 text-indigo-700 pointer-events-none py-1">
                  <UploadCloud className="w-5 h-5 animate-bounce text-indigo-600" />
                  <p className="text-xs font-bold">ここにファイルをドロップして添付</p>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-1 pointer-events-none">
                  <UploadCloud className="w-5 h-5 text-slate-400" />
                  <p className="text-xs text-slate-600 font-semibold">
                    ファイルをドラッグ＆ドロップ、または<span className="text-indigo-600 underline ml-1">クリックして選択</span>
                  </p>
                  <p className="text-[10px] text-slate-400">見積書、領収書、現場写真、PDF、画像など</p>
                </div>
              )}
            </div>

            {isUploading && (
              <div className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 mt-2">
                <Loader2 className="w-4 h-4 text-indigo-500 animate-spin" />
                <span>アップロード中...</span>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto mt-2">
                {attachments.map(att => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-semibold text-slate-700 truncate">{att.name}</span>
                      <span className="text-[10px] text-slate-400">({att.size})</span>
                    </div>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveAttachment(att.id);
                      }}
                      className="text-slate-400 hover:text-rose-600 p-0.5 rounded transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 発注申請・購入申請・補充申請の場合は明細リスト編集フォームを表示 */}
          {(type === 'purchase_order' || type === 'purchase_request' || type === 'inventory_issue') ? (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-sm font-bold text-slate-800 flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-indigo-600" />
                  <span>
                    {type === 'purchase_order' ? '発注品名・明細内訳' : type === 'purchase_request' ? '購入品明細' : '補充品名・明細内訳'}
                  </span>
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(type === 'purchase_order' || type === 'inventory_issue') && (
                    <button
                      type="button"
                      onClick={() => setItemPickerState({ mode: 'multi' })}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>マスタから複数追加</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={addPurchaseItem}
                    className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>明細行を追加</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {purchaseItems.map((item, idx) => {
                  const matchedMeta =
                    type !== 'purchase_request'
                      ? itemMasters.find(
                          (m) =>
                            (item.itemCode &&
                              m.code &&
                              m.code.toLowerCase() === item.itemCode.trim().toLowerCase()) ||
                            (item.itemName && m.name === item.itemName)
                        )
                      : undefined;
                  return (
                  <div key={idx} className="p-3 bg-slate-50/80 border border-slate-200/80 rounded-xl space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-500 border-b border-slate-200/50 pb-1.5 mb-1.5 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>明細 #{idx + 1}</span>
                        {matchedMeta && (
                          <>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold rounded border whitespace-nowrap ${
                                (matchedMeta.classificationCode === 'CLS_REPLENISH' ||
                                  (matchedMeta.classificationName || matchedMeta.category) === '補充')
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {matchedMeta.classificationName || matchedMeta.category || '補充'}
                            </span>
                            {matchedMeta.itemCategoryName && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-sky-50 text-sky-700 border-sky-200 whitespace-nowrap">
                                {matchedMeta.itemCategoryName}
                              </span>
                            )}
                            {matchedMeta.makerName && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-800 border-amber-200 whitespace-nowrap">
                                {matchedMeta.makerName}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(type === 'purchase_order' || type === 'inventory_issue') && (
                          <button
                            type="button"
                            onClick={() => setItemPickerState({ mode: 'single', rowIndex: idx })}
                            className="px-2 py-0.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-md transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-bold whitespace-nowrap"
                          >
                            <Search className="w-3 h-3" />
                            <span>マスタ選択</span>
                          </button>
                        )}
                        {purchaseItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removePurchaseItem(idx)}
                            className="text-rose-500 hover:text-rose-700 p-1 hover:bg-rose-50 rounded transition-colors cursor-pointer flex items-center gap-1 text-[11px] whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>削除</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-5 sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          品番
                        </label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={item.itemCode || ''}
                          onChange={e => handlePurchaseItemChange(idx, 'itemCode', e.target.value)}
                          placeholder="例: M3-001"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono font-medium text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                        />
                      </div>

                      <div className="col-span-7 sm:col-span-4">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">
                          品名 {type === 'purchase_request' ? <span className="text-slate-400 font-normal">(手入力)</span> : <span className="text-slate-400 font-normal">(マスタサジェスト/直接入力)</span>}
                        </label>
                        <input
                          type="text"
                          list={type === 'purchase_request' ? undefined : "item-master-list"}
                          required
                          autoComplete="off"
                          value={item.itemName}
                          onChange={e => handlePurchaseItemChange(idx, 'itemName', e.target.value)}
                          placeholder={type === 'purchase_request' ? "品名を手入力（例: 27インチ4Kモニター）" : "例: 27インチ4Kモニター、ワイヤレスマウス等"}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                        />
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">数量</label>
                        <input
                          type="number"
                          min="1"
                          required
                          autoComplete="off"
                          value={item.quantity !== undefined ? item.quantity : ''}
                          onChange={e => handlePurchaseItemChange(idx, 'quantity', e.target.value)}
                          placeholder="1"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none text-right"
                        />
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">単価 (円)</label>
                        <input
                          type="number"
                          min="0"
                          required
                          autoComplete="off"
                          value={item.unitPrice !== undefined ? item.unitPrice : ''}
                          onChange={e => handlePurchaseItemChange(idx, 'unitPrice', e.target.value)}
                          placeholder="0"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none text-right"
                        />
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">小計</label>
                        <div className="px-2.5 py-1.5 bg-slate-100/80 border border-slate-200/80 rounded-lg text-xs font-extrabold text-slate-800 text-right truncate">
                          ¥{(item.amount || 0).toLocaleString()}
                        </div>
                      </div>
                    </div>

                    <div>
                      <input
                        type="text"
                        autoComplete="off"
                        value={item.note || ''}
                        onChange={e => handlePurchaseItemChange(idx, 'note', e.target.value)}
                        placeholder="備考（例: 型番指定、色指定、納品先指定等）"
                        className="w-full px-2.5 py-1 bg-white/80 border border-slate-200 rounded-lg text-[11px] text-slate-600 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                      />
                    </div>
                  </div>
                  );
                })}
              </div>

              {/* 合計計算カード */}
              <div className="p-3.5 bg-indigo-50/70 border border-indigo-100 rounded-xl flex items-center justify-between">
                <div className="flex items-center gap-2 text-indigo-900 font-bold text-xs">
                  <Calculator className="w-4 h-4 text-indigo-600" />
                  <span>合計金額 （数量 × 単価）</span>
                </div>
                <div className="text-base font-black text-indigo-700">
                  ¥{totalPurchaseAmount.toLocaleString()}
                </div>
              </div>

              {/* 明細の下に「備考（任意）」を表示 */}
              <div className="pt-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  備考 <span className="text-slate-400 font-normal">(任意)</span>
                </label>
                <textarea
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs leading-relaxed resize-none h-16"
                  placeholder="その他特記事項や納品・補給時の注意事項など（任意）..."
                />
              </div>
            </div>
          ) : (
            (type === 'business_trip' || type === 'other') && (
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5">金額（円）</label>
                <input
                  type="number"
                  autoComplete="off"
                  value={amount}
                  onChange={e => setAmount(e.target.value ? Number(e.target.value) : '')}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-bold text-slate-800 transition-colors"
                  placeholder="0"
                  min="0"
                />
              </div>
            )
          )}

          {type === 'business_trip' && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5">開始日</label>
                <input
                  type="date"
                  autoComplete="off"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1.5">終了日</label>
                <input
                  type="date"
                  autoComplete="off"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-xs font-semibold"
                />
              </div>
            </div>
          )}

          {/* 承認フローの選択 */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div>
              <label className="block text-sm font-bold text-slate-800 mb-1.5 flex items-center gap-2">
                <GitMerge className="w-4 h-4 text-indigo-600" />
                <span>適用する承認フロー・承認者</span>
              </label>

              <select
                value={selectedFlowId}
                onChange={e => {
                  setSelectedFlowId(e.target.value);
                  setStepManualOverrides({});
                }}
                className="w-full px-3.5 py-2.5 bg-indigo-50/60 border border-indigo-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 font-bold text-indigo-950 transition-colors cursor-pointer"
              >
                {approvalFlows.map(flow => {
                  const badge = getFlowMatchBadge(flow, type, reportOfficeId, offices);
                  return (
                    <option key={flow.id} value={flow.id}>
                      {flow.name} ({flow.steps.length}段階承認){badge ? ` ${badge}` : ''}
                    </option>
                  );
                })}
                <option value="manual">-- 手動で承認者を直接1名指定 --</option>
              </select>
            </div>

            {/* 手動指定の場合 */}
            {selectedFlowId === 'manual' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">承認者を選択</label>
                <select
                  value={manualApproverId}
                  onChange={e => setManualApproverId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium text-slate-800"
                >
                  <option value="">-- 選択してください --</option>
                  {allUsers
                    .filter(u => u.id !== applicantUser.id)
                    .map(u => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.office || ''} / {u.division || ''} / {u.position || ''})
                      </option>
                    ))}
                </select>
              </div>
            )}

            {/* 選択した承認フローにおける実際の承認ルート（プレビュー） */}
            {selectedFlowId !== 'manual' && currentFlow && routePreview && (
              <div className="p-4 bg-slate-50 border border-indigo-100 rounded-2xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-indigo-600" />
                    <span>実際の承認ルート（対象拠点: {reportOffice || applicantUser.office || '本社'}）</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {routePreview.hasUnresolved && (
                      <span className="text-[10px] font-extrabold text-rose-700 bg-rose-100 px-2 py-0.5 rounded border border-rose-200 whitespace-nowrap">
                        未設定あり（要手動選択）
                      </span>
                    )}
                    <span className="text-[10px] font-extrabold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded border border-indigo-200 whitespace-nowrap">
                      有効 {routePreview.effectiveSteps.length}段階ルート
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  {/* 申請者自身 */}
                  <div className="flex items-center gap-2 text-xs">
                    <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 font-bold flex items-center justify-center text-[10px] shrink-0">
                      発
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="font-bold text-slate-800">{applicantUser.name}</span>
                      <span className="text-slate-400 text-[10px] ml-1.5">(あなた / 申請者)</span>
                    </div>
                  </div>

                  {/* ステップ順序展開 */}
                  {routePreview.previewItems.map((item) => {
                    const isSkipped = item.skipReason !== null;
                    const isUnresolved = item.isUnresolved;
                    const isFirstEffective = !isSkipped && !isUnresolved && item.effectiveStepNumber === 1;
                    const hasManualPick = !!stepManualOverrides[item.originalIndex];

                    return (
                      <React.Fragment key={item.originalIndex}>
                        <div className={`pl-2.5 border-l-2 ml-3 py-1 ${
                          isUnresolved
                            ? 'border-rose-400'
                            : isSkipped
                              ? 'border-slate-300'
                              : 'border-indigo-200'
                        }`}>
                          {isUnresolved ? (
                            <div className="p-3 rounded-xl border-2 border-rose-200 bg-rose-50/70 space-y-2">
                              <div className="flex items-start gap-2">
                                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-extrabold text-rose-900">
                                      {item.stepName}
                                    </span>
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 whitespace-nowrap">
                                      担当者未設定（手動指定必須）
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-rose-800 mt-0.5">
                                    {item.unresolvedReason || 'このステップの承認者が未設定です。承認者を手動で選択してください。'}
                                  </p>
                                </div>
                              </div>
                              <select
                                value={stepManualOverrides[item.originalIndex] || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setStepManualOverrides(prev => {
                                    const next = { ...prev };
                                    if (val) next[item.originalIndex] = val;
                                    else delete next[item.originalIndex];
                                    return next;
                                  });
                                }}
                                className="w-full px-3 py-2 bg-white border border-rose-300 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500 cursor-pointer"
                              >
                                <option value="">-- 承認者を手動で選択してください（必須） --</option>
                                {allUsers
                                  .filter(u => u.id !== applicantUser.id)
                                  .map(u => (
                                    <option key={u.id} value={u.id}>
                                      {u.name} ({u.office || ''} / {u.division || ''} / {u.position || ''})
                                    </option>
                                  ))}
                              </select>
                            </div>
                          ) : (
                            <div className={`flex flex-col gap-2 p-2.5 rounded-xl border transition-all ${
                              isSkipped
                                ? 'bg-slate-100/90 border-dashed border-slate-300 text-slate-400 opacity-70 shadow-none'
                                : item.isOrStep && item.candidates.length > 1
                                ? 'bg-violet-50/40 border-violet-200 shadow-2xs'
                                : 'bg-white border-slate-200 shadow-2xs'
                            }`}>
                              <div className="flex items-start gap-2.5">
                                <div className={`w-6 h-6 rounded-full font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5 ${
                                  isSkipped
                                    ? 'bg-slate-300 text-slate-600'
                                    : isFirstEffective
                                      ? (item.isOrStep && item.candidates.length > 1 ? 'bg-violet-600 text-white ring-2 ring-violet-200' : 'bg-indigo-600 text-white ring-2 ring-indigo-200')
                                      : (item.isOrStep && item.candidates.length > 1 ? 'bg-violet-100 text-violet-800' : 'bg-slate-100 text-slate-700')
                                }`}>
                                  {isSkipped ? '−' : item.effectiveStepNumber}
                                </div>

                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {!(item.isOrStep && item.candidates.length > 1) && (
                                      <span className={`font-extrabold text-xs ${isSkipped ? 'text-slate-500 line-through' : 'text-slate-900'}`}>
                                        {item.user?.name || '不明'}
                                      </span>
                                    )}
                                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                      isSkipped
                                        ? 'bg-slate-200/80 text-slate-600 border-slate-300'
                                        : 'text-indigo-700 bg-indigo-50 border-indigo-100'
                                    }`}>
                                      {item.stepName}
                                    </span>
                                    {item.isOrStep && item.candidates.length > 1 && !isSkipped && (
                                      <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 border border-violet-200 whitespace-nowrap">
                                        OR承認（いずれか1名）
                                      </span>
                                    )}
                                    {!(item.isOrStep && item.candidates.length > 1) && item.label && (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 whitespace-nowrap">
                                        {item.label}
                                      </span>
                                    )}
                                    {item.isManualOverride && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                                        手動指定
                                      </span>
                                    )}
                                    {item.skipReason === 'self_approval' && (
                                      <span className="text-[10px] font-extrabold text-slate-600 bg-slate-200/90 px-1.5 py-0.5 rounded border border-slate-300 whitespace-nowrap">
                                        申請者本人のため自動スキップ
                                      </span>
                                    )}
                                    {item.skipReason === 'duplicate_approver' && (
                                      <span className="text-[10px] font-extrabold text-slate-600 bg-slate-200/90 px-1.5 py-0.5 rounded border border-slate-300 whitespace-nowrap">
                                        同一承認者のため自動スキップ
                                      </span>
                                    )}
                                  </div>

                                  {item.isOrStep && item.candidates.length > 1 ? (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                      {item.candidates.map((cand, cIdx) => (
                                        <React.Fragment key={cand.user.id}>
                                          {cIdx > 0 && (
                                            <span className="text-[9px] font-black text-violet-600 bg-violet-100/80 px-1 py-0.2 rounded">
                                              OR
                                            </span>
                                          )}
                                          <span
                                            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-lg border ${
                                              isSkipped
                                                ? 'bg-slate-200/60 border-slate-300 text-slate-500 line-through'
                                                : 'bg-white border-violet-200 text-slate-800'
                                            }`}
                                          >
                                            <span>{cand.user.name}</span>
                                            {cand.shortRuleLabel && (
                                              <span className="text-[9px] font-semibold text-violet-700">
                                                ({cand.shortRuleLabel})
                                              </span>
                                            )}
                                          </span>
                                        </React.Fragment>
                                      ))}
                                    </div>
                                  ) : (
                                    item.user && (
                                      <p className="text-[10px] text-slate-500 truncate">
                                        {item.user.office || ''} / {item.user.division || ''} / {item.user.position || ''}
                                      </p>
                                    )
                                  )}

                                  {item.excludedSelf && !isSkipped && (
                                    <p className="text-[10px] text-violet-700 font-medium">
                                      ※ 申請者本人はOR候補から自動除外されました
                                    </p>
                                  )}
                                  {item.partialUnresolvedWarnings && item.partialUnresolvedWarnings.length > 0 && !isSkipped && (
                                    <p className="text-[10px] text-amber-700 font-medium">
                                      ※ 一部のOR条件は未設定のため除外: {item.partialUnresolvedWarnings.join(' / ')}
                                    </p>
                                  )}
                                </div>

                                {hasManualPick && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setStepManualOverrides(prev => {
                                        const next = { ...prev };
                                        delete next[item.originalIndex];
                                        return next;
                                      });
                                    }}
                                    className="text-[10px] font-bold text-slate-500 hover:text-rose-600 px-1.5 py-0.5 rounded border border-slate-200 hover:border-rose-200 bg-slate-50 cursor-pointer shrink-0 whitespace-nowrap"
                                  >
                                    変更
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  })}

                  {/* 全ステップが自動スキップされた場合のフォールバック手動承認者指定 */}
                  {routePreview.allStepsSkipped && (
                    <div className="pl-2.5 border-l-2 border-amber-400 ml-3 py-1">
                      <div className="p-3 rounded-xl border-2 border-amber-200 bg-amber-50/80 space-y-2">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="text-xs text-amber-900">
                            <p className="font-extrabold">申請者本人スキップにより承認者が0名になりました</p>
                            <p className="text-[11px] text-amber-800 mt-0.5">
                              上位承認者または別の承認者を手動で1名指定してください（必須）。
                            </p>
                          </div>
                        </div>
                        <select
                          value={fallbackManualApproverId}
                          onChange={(e) => setFallbackManualApproverId(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
                        >
                          <option value="">-- 承認者を手動で選択してください（必須） --</option>
                          {allUsers
                            .filter(u => u.id !== applicantUser.id)
                            .map(u => (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.office || ''} / {u.division || ''} / {u.position || ''})
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {/* 完了 */}
                  <div className="pl-2.5 border-l-2 border-emerald-300 ml-3 py-1">
                    <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50/80 p-2 rounded-xl border border-emerald-200 font-bold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>最終承認完了 (決裁完了)</span>
                    </div>
                  </div>
                </div>

                {/* 初回確認待ちの注意アナウンス */}
                {firstActiveItem?.user && !routePreview.hasUnresolved && (
                  <div className="pt-2 border-t border-slate-200/60 space-y-1 text-[11px] text-indigo-900">
                    <div className="flex items-start gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                      {firstActiveItem.isOrStep && firstActiveItem.candidates.length > 1 ? (
                        <span>
                          申請提出後は、1次承認候補の{' '}
                          <strong className="font-extrabold underline text-violet-700">
                            {firstActiveItem.candidates.map(c => c.user.name).join('・')}
                          </strong>{' '}
                          さん（いずれか1名）に承認依頼が届きます。
                        </span>
                      ) : (
                        <span>
                          申請提出後は、まず 1次承認者の <strong className="font-extrabold underline text-indigo-700">{firstActiveItem.user.name}</strong> さんに承認依頼が届きます。
                        </span>
                      )}
                    </div>
                    {routePreview.previewItems.some(r => r.skipReason !== null) && (
                      <div className="flex items-start gap-1.5 text-slate-600 pl-0.5 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          ※グレー表示のステップは申請者本人または重複承認者のため、自動的にスキップされます。
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              キャンセル
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={isUploading}
                className="px-4 py-2.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer border border-slate-200/80 shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Save className="w-4 h-4 text-slate-500 animate-pulse-slow" />
                <span>一時保存 (下書き)</span>
              </button>
              <button
                type="submit"
                disabled={isUploading}
                className="px-6 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 rounded-xl transition-all shadow-sm cursor-pointer flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Send className="w-4 h-4" />
                <span>{initialData && initialData.status !== 'draft' ? (isUploading ? 'アップロード中...' : '修正して再申請する') : (isUploading ? 'アップロード中...' : '申請を提出する')}</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      <ConfirmModal
        {...confirmModal}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
      />

      <ItemMasterPickerModal
        isOpen={Boolean(itemPickerState)}
        onClose={() => setItemPickerState(null)}
        applicationType={type}
        mode={itemPickerState?.mode || 'single'}
        itemMasters={itemMasters}
        onSelectSingle={handleSelectSingleItemFromPicker}
        onSelectMultiple={handleSelectMultipleItemsFromPicker}
        initialSelectedNames={purchaseItems.map((p) => p.itemName).filter(Boolean)}
      />
    </div>
  );
}

