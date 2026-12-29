'use client';

import React, { useState, useEffect, useCallback } from 'react';
import type { Method, CustomEquipment } from '@/lib/core/config';
import { equipmentList } from '@/lib/core/config';
import { getCommonMethodsForEquipment } from '@/lib/brewing/methodAvailability';
import { loadCustomEquipments } from '@/lib/stores/customEquipmentStore';
import { loadCustomMethods } from '@/lib/stores/customMethodStore';
import { filterHiddenEquipments } from '@/lib/stores/settingsStore';
import { isCoffeeOnlyNoteParams } from '@/lib/notes/noteDisplay';
import { SettingsOptions } from '@/components/settings/Settings';
import hapticsUtils from '@/lib/ui/haptics';
import EquipmentCategoryBar from './EquipmentCategoryBar';
import MethodSelector from './MethodSelector';
import PickerDrawerFrame from './PickerDrawerFrame';
import { resolvePickerSelection } from './noteCatalogSelection';

export interface EquipmentMethodSelection {
  equipmentId: string;
  equipmentName: string;
  methodId?: string;
  methodName?: string;
  method?: Method;
}

export interface EquipmentMethodPickerDrawerProps {
  /** 是否打开 */
  isOpen: boolean;
  /** 关闭回调 */
  onClose: () => void;
  /** 选择完成回调（选择方案后触发） */
  onSelect: (selection: EquipmentMethodSelection) => void;
  /** 当前选中的器具ID */
  selectedEquipmentId?: string;
  /** 当前选中的方案ID或名称 */
  selectedMethodId?: string;
  /** 笔记保存的方案参数（编辑模式时传入） */
  initialParams?: Partial<Method['params']>;
  /** 设置选项（用于过滤隐藏的器具和方案） */
  settings?: SettingsOptions;
  /** 是否启用触感反馈 */
  hapticFeedback?: boolean;
}

/**
 * 器具方案选择抽屉组件
 * 复用 EquipmentCategoryBar + MethodSelector 组件
 * 设计模式参考 CoffeeBeanPickerDrawer
 */
const EquipmentMethodPickerDrawer: React.FC<
  EquipmentMethodPickerDrawerProps
> = ({
  isOpen,
  onClose,
  onSelect,
  selectedEquipmentId,
  selectedMethodId,
  initialParams,
  settings,
  hapticFeedback = true,
}) => {
  // 数据状态
  const [customEquipments, setCustomEquipments] = useState<CustomEquipment[]>(
    []
  );
  const [customMethodsByEquipment, setCustomMethodsByEquipment] = useState<
    Record<string, Method[]>
  >({});
  const [dataLoaded, setDataLoaded] = useState(false);

  // 选择状态 - 用户在抽屉内的临时修改；未修改前始终跟随解析后的外部初始值
  const [draftSelection, setDraftSelection] = useState<{
    equipmentId: string;
    methodId: string;
  } | null>(null);
  // 保存最后选择的方案对象，用于回调
  const [lastSelectedMethodState, setLastSelectedMethodState] = useState<{
    equipmentId: string;
    methodId: string;
    method: Method | undefined;
  } | null>(null);

  // 加载自定义数据
  useEffect(() => {
    if (isOpen && !dataLoaded) {
      Promise.all([loadCustomEquipments(), loadCustomMethods()])
        .then(([equipments, methodsByEquipment]) => {
          setCustomEquipments(equipments);
          setCustomMethodsByEquipment(methodsByEquipment);
          setDataLoaded(true);
        })
        .catch(error => console.error('加载数据失败:', error));
    }
  }, [isOpen, dataLoaded]);

  // 每次打开或外部选中值变化时清空抽屉内临时选择
  useEffect(() => {
    if (isOpen) {
      setDraftSelection(null);
      setLastSelectedMethodState(null);
    }
  }, [isOpen, selectedEquipmentId, selectedMethodId]);

  // 触感反馈
  const triggerHaptic = useCallback(() => {
    if (hapticFeedback) {
      hapticsUtils.light();
    }
  }, [hapticFeedback]);

  // 构建可用器具列表
  const availableEquipments = React.useMemo(() => {
    const baseEquipments = [...equipmentList];
    const allEquipments = [...baseEquipments, ...customEquipments];
    return settings ? filterHiddenEquipments(allEquipments) : allEquipments;
  }, [customEquipments, settings]);

  // 解析外部传入的初始器具和方案（复用 catalogReferences 单一真相）
  const initialSelection = React.useMemo(
    () =>
      resolvePickerSelection(
        { equipment: selectedEquipmentId, method: selectedMethodId },
        customEquipments,
        customMethodsByEquipment,
        settings?.equipmentNameOverrides
      ),
    [
      selectedEquipmentId,
      selectedMethodId,
      customEquipments,
      customMethodsByEquipment,
      settings?.equipmentNameOverrides,
    ]
  );

  const tempEquipmentId =
    draftSelection?.equipmentId ?? initialSelection.equipmentId;
  const tempMethodId = draftSelection
    ? draftSelection.methodId
    : initialSelection.methodKey;
  const lastSelectedMethod =
    lastSelectedMethodState?.equipmentId === tempEquipmentId &&
    lastSelectedMethodState.methodId === tempMethodId
      ? lastSelectedMethodState.method
      : undefined;

  // 获取当前器具的通用方案
  const commonMethodsForEquipment = React.useMemo(() => {
    if (!tempEquipmentId) return [];
    const hiddenIds = settings?.hiddenCommonMethods?.[tempEquipmentId] || [];

    return getCommonMethodsForEquipment(
      tempEquipmentId,
      customEquipments
    ).filter(method => !hiddenIds.includes(method.id || method.name));
  }, [tempEquipmentId, customEquipments, settings]);

  // 获取当前器具的自定义方案
  const customMethodsForEquipment = React.useMemo(() => {
    if (!tempEquipmentId) return [];
    return customMethodsByEquipment[tempEquipmentId] || [];
  }, [tempEquipmentId, customMethodsByEquipment]);

  const isInitialSelection =
    Boolean(initialSelection.methodKey) &&
    tempEquipmentId === initialSelection.equipmentId &&
    tempMethodId === initialSelection.methodKey;
  const shouldPassInitialParams =
    isInitialSelection ||
    (!initialSelection.methodKey && isCoffeeOnlyNoteParams(initialParams));

  // 处理器具选择
  const handleEquipmentSelect = useCallback(
    (equipmentId: string) => {
      triggerHaptic();
      // 切换器具时清空方案选择
      setDraftSelection({ equipmentId, methodId: '' });
      setLastSelectedMethodState(null);
    },
    [triggerHaptic]
  );

  // 处理方案选择 - MethodSelector 内部选择方案时触发（只选中，不关闭）
  const handleMethodSelect = useCallback(
    (methodId: string) => {
      triggerHaptic();
      setDraftSelection({ equipmentId: tempEquipmentId, methodId });

      // 找到选中的方案
      const allMethods = [
        ...customMethodsForEquipment,
        ...commonMethodsForEquipment,
      ];
      const selectedMethod = allMethods.find(
        m => m.id === methodId || m.name === methodId
      );
      setLastSelectedMethodState({
        equipmentId: tempEquipmentId,
        methodId,
        method: selectedMethod,
      });
    },
    [
      triggerHaptic,
      tempEquipmentId,
      customMethodsForEquipment,
      commonMethodsForEquipment,
    ]
  );

  const handleSkipMethodSelect = useCallback(() => {
    triggerHaptic();
    onSelect({
      equipmentId: '',
      equipmentName: '',
      methodId: undefined,
      methodName: undefined,
      method: undefined,
    });
    onClose();
  }, [onClose, onSelect, triggerHaptic]);

  // 处理方案参数变化（MethodSelector 内部编辑参数时）
  const handleParamsChange = useCallback(
    (method: Method) => {
      // 更新最后选择的方案（带修改后的参数）
      setLastSelectedMethodState({
        equipmentId: tempEquipmentId,
        methodId: tempMethodId,
        method,
      });
    },
    [tempEquipmentId, tempMethodId]
  );

  // 确认选择
  const handleConfirm = useCallback(() => {
    if (!tempEquipmentId) return;

    triggerHaptic();
    const selectedEquipment = availableEquipments.find(
      eq => eq.id === tempEquipmentId
    );

    // 回调选择结果（使用 lastSelectedMethod 包含修改后的参数）
    onSelect({
      equipmentId: tempEquipmentId,
      equipmentName: selectedEquipment?.name || tempEquipmentId,
      methodId: tempMethodId || undefined,
      methodName: lastSelectedMethod?.name || tempMethodId || undefined,
      method: lastSelectedMethod,
    });

    // 关闭抽屉
    onClose();
  }, [
    triggerHaptic,
    tempEquipmentId,
    tempMethodId,
    availableEquipments,
    lastSelectedMethod,
    onSelect,
    onClose,
  ]);

  return (
    <PickerDrawerFrame
      isOpen={isOpen}
      onClose={onClose}
      historyId="equipment-method-picker-drawer"
    >
      <div className="flex h-full flex-col overflow-hidden px-6 pt-6">
        {/* 器具分类栏 - 复用 EquipmentCategoryBar */}
        <div className="shrink-0">
          <EquipmentCategoryBar
            selectedEquipment={tempEquipmentId}
            customEquipments={customEquipments}
            onEquipmentSelect={handleEquipmentSelect}
            settings={settings}
          />
        </div>

        {/* 方案选择列表 - 复用 MethodSelector */}
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          <MethodSelector
            selectedEquipment={tempEquipmentId}
            selectedMethod={tempMethodId}
            customMethods={customMethodsForEquipment}
            commonMethods={commonMethodsForEquipment}
            onMethodSelect={handleMethodSelect}
            onSkipMethodSelect={handleSkipMethodSelect}
            onParamsChange={handleParamsChange}
            initialParams={shouldPassInitialParams ? initialParams : undefined}
            preserveMeasuredParams={isInitialSelection}
          />
        </div>

        {/* 底部按钮 */}
        <div className="flex shrink-0 gap-3 pt-3 pb-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-full bg-neutral-100 py-3 text-sm font-medium text-neutral-800 transition-colors hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!tempEquipmentId}
            className="flex-1 rounded-full bg-neutral-900 py-3 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-100"
          >
            确定
          </button>
        </div>
      </div>
    </PickerDrawerFrame>
  );
};

export default EquipmentMethodPickerDrawer;
