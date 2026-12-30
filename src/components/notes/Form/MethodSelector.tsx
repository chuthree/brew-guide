'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { measuredMethodParams, editMethodParams } from './methodParamEditing';
import { Method } from '@/lib/core/config';
import { isCoffeeOnlyNoteParams } from '@/lib/notes/noteDisplay';
import GrindSizeInput from '@/components/ui/GrindSizeInput';
import { useSettingsStore } from '@/lib/stores/settingsStore';
import { useCustomMethodStore } from '@/lib/stores/customMethodStore';
import { showToast } from '@/components/common/feedback/LightToast';
import {
  getEspressoExtractionTime,
  getEspressoLiquidWeight,
  getEspressoParamRows,
} from '@/lib/brewing/methodDisplay';

interface MethodSelectorProps {
  selectedEquipment: string;
  selectedMethod: string;
  customMethods: Method[];
  commonMethods: Method[];
  onMethodSelect: (methodId: string) => void;
  onSkipMethodSelect?: () => void;
  onParamsChange: (method: Method) => void;
  /** 笔记保存的方案参数（编辑模式时优先使用） */
  initialParams?: Partial<Method['params']>;
  preserveMeasuredParams?: boolean;
  /** 是否显示顶部的跳过方案选项，默认 true */
  showSkipOption?: boolean;
  /** 是否将参数修改和还原持久化到全局 methodParamOverrides（仅手动添加笔记开启） */
  persistOverrides?: boolean;
  searchQuery?: string;
  allowCreate?: boolean;
  onSearchComplete?: () => void;
}

interface EditingValues {
  coffee: string;
  ratio: string;
  grindSize: string;
  water: string;
  time: string;
  temp: string;
}

const SCROLLABLE_OVERFLOW_PATTERN = /(auto|scroll|overlay)/;

const findScrollableAncestor = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement;

  while (parent) {
    const style = window.getComputedStyle(parent);
    const canScrollY = SCROLLABLE_OVERFLOW_PATTERN.test(style.overflowY);

    if (canScrollY && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }

    parent = parent.parentElement;
  }

  return null;
};

// 从带单位的字符串中提取数字
const extractNumber = (str: string): string => {
  const match = str.match(/(\d+(\.\d+)?)/);
  return match ? match[0] : '';
};

// 从 "1:15" 格式中提取比例数字
const extractRatioNumber = (ratio: string): string => {
  const match = ratio.match(/1:(\d+(\.\d+)?)/);
  return match ? match[1] : '';
};

// 根据粉量和比例计算水量
const calculateWater = (coffee: string, ratio: string): string => {
  if (!coffee || !ratio) return '';
  const coffeeVal = parseFloat(coffee);
  const ratioVal = parseFloat(ratio);
  if (isNaN(coffeeVal) || isNaN(ratioVal) || coffeeVal <= 0 || ratioVal <= 0)
    return '';
  return String(Math.round(coffeeVal * ratioVal));
};

// 从 Method 提取编辑值
const extractEditingValues = (
  method: Method,
  isEspresso = false
): EditingValues => ({
  coffee: extractNumber(method.params.coffee),
  ratio: extractRatioNumber(method.params.ratio),
  grindSize: method.params.grindSize || '',
  water: extractNumber(method.params.water),
  time: isEspresso
    ? (getEspressoExtractionTime(method)?.toString() ?? '')
    : (method.params.stages?.[0]?.duration?.toString() ?? ''),
  temp: extractNumber(method.params.temp || ''),
});

const MethodSelector: React.FC<MethodSelectorProps> = ({
  selectedEquipment,
  selectedMethod,
  customMethods,
  commonMethods,
  onMethodSelect,
  onSkipMethodSelect,
  onParamsChange,
  initialParams,
  preserveMeasuredParams = false,
  showSkipOption = true,
  persistOverrides = false,
  searchQuery = '',
  allowCreate = false,
  onSearchComplete,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const creatingRef = useRef(false);
  const activeRef = useRef(true);
  const methodsInitialized = useCustomMethodStore(state => state.initialized);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);
  const query = searchQuery.trim();
  const normalizedQuery = query.toLocaleLowerCase();
  const matchesQuery = (method: Method) =>
    method.name.toLocaleLowerCase().includes(normalizedQuery);
  const filteredCustomMethods = customMethods.filter(matchesQuery);
  const filteredCommonMethods = commonMethods.filter(matchesQuery);
  const canCreate =
    allowCreate &&
    selectedEquipment &&
    query &&
    ![...customMethods, ...commonMethods].some(
      method => method.name.trim().toLocaleLowerCase() === normalizedQuery
    );

  const handleCreate = async () => {
    if (!canCreate || !methodsInitialized || creatingRef.current) return;
    creatingRef.current = true;
    setIsCreating(true);
    try {
      const method = await useCustomMethodStore
        .getState()
        .addMethod(selectedEquipment, {
          name: query,
          params: measuredMethodParams(),
        });
      if (activeRef.current) {
        onMethodSelect(method.id || method.name);
        onSearchComplete?.();
      }
    } catch (error) {
      console.error('创建方案失败:', error);
      showToast({ type: 'error', title: '创建方案失败，请重试' });
    } finally {
      creatingRef.current = false;
      setIsCreating(false);
    }
  };

  const isEspresso =
    selectedEquipment.toLowerCase().includes('espresso') ||
    selectedEquipment.includes('意式');

  const [editingValues, setEditingValues] = useState<EditingValues | null>(
    null
  );

  // 记录当前初始化的方案，避免重复初始化
  const initializedMethodRef = useRef<string | null>(null);
  const [effectiveParams, setEffectiveParams] = useState<Method['params']>(() =>
    measuredMethodParams(initialParams)
  );
  const selectedMethodElementRef = useRef<HTMLDivElement | null>(null);

  // Store 方法与覆盖参数
  const setMethodParamOverride = useSettingsStore(
    state => state.setMethodParamOverride
  );
  const clearMethodParamOverride = useSettingsStore(
    state => state.clearMethodParamOverride
  );
  const methodParamOverrides = useSettingsStore(
    state => state.settings.methodParamOverrides
  );

  const findMethod = useCallback(
    (methodId: string): Method | undefined =>
      customMethods.find(m => m.id === methodId || m.name === methodId) ??
      commonMethods.find(m => m.id === methodId || m.name === methodId),
    [customMethods, commonMethods]
  );

  // 获取覆盖参数
  const getOverride = useCallback(
    (methodId: string) => {
      if (!selectedEquipment || !methodId) return null;
      const key = `${selectedEquipment}:${methodId}`;
      return methodParamOverrides?.[key] ?? null;
    },
    [selectedEquipment, methodParamOverrides]
  );

  /**
   * 检查 initialParams 是否为空占位符（快捷记录）
   *
   * 快捷记录只保存 coffee 字段，其他参数为空字符串
   * 这种情况下应该保留 coffee 值，但其他参数使用方案的默认参数或设置覆盖
   */
  const isEmptyPlaceholder = useCallback(
    (params?: Partial<Method['params']>): boolean => {
      return isCoffeeOnlyNoteParams(params);
    },
    []
  );

  /**
   * 从空占位符中提取 coffee 值
   */
  const extractCoffeeFromPlaceholder = useCallback(
    (params?: Partial<Method['params']>): string | undefined => {
      if (!params || !isEmptyPlaceholder(params)) return undefined;
      return params.coffee;
    },
    [isEmptyPlaceholder]
  );

  // 初始化编辑值 - 仅在方案变化时执行
  // 优先级：initialParams（笔记保存的参数，非空占位符） > override（设置覆盖） > method.params（方案原始参数）
  // 特殊处理：如果 initialParams 是空占位符，保留其 coffee 值，其他参数使用 override 或方案默认值
  useEffect(() => {
    if (!selectedMethod || !selectedEquipment) return;

    // 如果已经初始化过这个方案，不再重复
    const initKey = `${selectedEquipment}:${selectedMethod}`;
    if (initializedMethodRef.current === initKey) return;

    const method = findMethod(selectedMethod);
    if (!method) return;

    initializedMethodRef.current = initKey;

    // 如果有 initialParams（从笔记传入），且不是空占位符，优先使用它
    if (
      preserveMeasuredParams ||
      (initialParams && !isEmptyPlaceholder(initialParams))
    ) {
      const measured = measuredMethodParams(initialParams);
      setEffectiveParams(measured);
      setEditingValues({
        coffee: extractNumber(measured.coffee || ''),
        ratio: extractRatioNumber(measured.ratio || ''),
        grindSize: measured.grindSize || '',
        water: extractNumber(
          (isEspresso
            ? measured.liquidWeight || measured.water
            : measured.water) || ''
        ),
        time:
          measured.extractionTime?.toString() ??
          measured.stages?.[0]?.duration?.toString() ??
          '',
        temp: extractNumber(measured.temp || ''),
      });

      // 通知父组件
      const methodWithNoteParams = {
        ...method,
        params: measured,
      };
      onParamsChange(methodWithNoteParams);
      return;
    }

    // initialParams 是空占位符或不存在，使用 override 或方案默认值
    // 如果是空占位符，保留 coffee 值
    const placeholderCoffee = extractCoffeeFromPlaceholder(initialParams);
    const override = getOverride(selectedMethod);

    if (override) {
      // 有覆盖参数，使用覆盖值（包括空字符串）
      // 如果有空占位符的 coffee，优先使用它
      setEditingValues({
        coffee: extractNumber(
          placeholderCoffee ?? override.coffee ?? method.params.coffee
        ),
        ratio: extractRatioNumber(override.ratio ?? method.params.ratio),
        grindSize: override.grindSize ?? method.params.grindSize ?? '',
        water: extractNumber(override.water ?? method.params.water),
        time:
          override.extractionTime?.toString() ??
          getEspressoExtractionTime(method)?.toString() ??
          '',
        temp: extractNumber(override.temp ?? method.params.temp ?? ''),
      });
    } else {
      // 无覆盖，使用原始值
      // 如果有空占位符的 coffee，优先使用它
      const defaultValues = extractEditingValues(method, isEspresso);
      setEditingValues({
        ...defaultValues,
        coffee: extractNumber(placeholderCoffee ?? method.params.coffee),
      });
    }

    // 通知父组件
    // 如果有空占位符的 coffee，使用它；否则使用 override 或方案默认值
    const effectiveCoffee =
      placeholderCoffee ?? override?.coffee ?? method.params.coffee;

    const effectiveMethod = override
      ? {
          ...method,
          params: {
            ...method.params,
            coffee: effectiveCoffee,
            water: override.water ?? method.params.water,
            ratio: override.ratio ?? method.params.ratio,
            grindSize: override.grindSize ?? method.params.grindSize,
            temp: override.temp ?? method.params.temp,
            ...(isEspresso
              ? {
                  extractionTime: getEspressoExtractionTime(method, override),
                  liquidWeight: getEspressoLiquidWeight(method, override),
                }
              : {}),
            // 如果有覆盖的萃取时长，更新 stages
            stages:
              override.extractionTime !== undefined
                ? method.params.stages?.map((s, i) =>
                    i === 0 ? { ...s, duration: override.extractionTime } : s
                  )
                : method.params.stages,
          },
        }
      : {
          ...method,
          params: {
            ...method.params,
            coffee: effectiveCoffee,
            ...(isEspresso
              ? {
                  extractionTime: getEspressoExtractionTime(method),
                  liquidWeight: getEspressoLiquidWeight(method),
                }
              : {}),
          },
        };
    setEffectiveParams(effectiveMethod.params);
    onParamsChange(effectiveMethod);
  }, [
    selectedMethod,
    selectedEquipment,
    findMethod,
    getOverride,
    onParamsChange,
    initialParams,
    preserveMeasuredParams,
    isEspresso,
    isEmptyPlaceholder,
    extractCoffeeFromPlaceholder,
  ]);

  useEffect(() => {
    if (!selectedMethod) return;

    const scrollSelectedMethodIntoView = () => {
      const selectedElement = selectedMethodElementRef.current;
      if (!selectedElement) return;

      const scrollContainer = findScrollableAncestor(selectedElement);

      if (!scrollContainer) {
        selectedElement.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        return;
      }

      const containerRect = scrollContainer.getBoundingClientRect();
      const elementRect = selectedElement.getBoundingClientRect();
      const elementTop =
        elementRect.top - containerRect.top + scrollContainer.scrollTop;
      const centeredTop =
        elementTop - (scrollContainer.clientHeight - elementRect.height) / 2;

      scrollContainer.scrollTo({
        top: Math.max(0, centeredTop),
        behavior: 'auto',
      });
    };

    const animationFrameId = requestAnimationFrame(
      scrollSelectedMethodIntoView
    );
    return () => cancelAnimationFrame(animationFrameId);
  }, [selectedEquipment, selectedMethod, customMethods, commonMethods, query]);

  // 处理方案选择
  const handleMethodClick = useCallback(
    (methodId: string) => {
      onSearchComplete?.();
      if (methodId === selectedMethod) return;

      // 重置初始化标记，允许新方案初始化
      initializedMethodRef.current = null;
      onMethodSelect(methodId);
    },
    [selectedMethod, onMethodSelect, onSearchComplete]
  );

  const handleSkipMethodClick = useCallback(() => {
    initializedMethodRef.current = null;
    onSkipMethodSelect?.();
  }, [onSkipMethodSelect]);

  // 还原方案参数
  const handleResetParams = useCallback(
    (method: Method) => {
      if (persistOverrides) {
        const methodId = method.id || method.name;
        void clearMethodParamOverride(selectedEquipment, methodId);
      }
      setEditingValues(extractEditingValues(method, isEspresso));
      setEffectiveParams(method.params);
      onParamsChange(method);
    },
    [
      persistOverrides,
      selectedEquipment,
      clearMethodParamOverride,
      isEspresso,
      onParamsChange,
    ]
  );

  // 参数更新 - 简单直接，不做过多干涉
  const updateParam = useCallback(
    (key: keyof EditingValues, value: string) => {
      const method = findMethod(selectedMethod);
      if (!method || !editingValues) return;

      // 直接更新编辑值
      const newValues = { ...editingValues, [key]: value };

      // 非意式：修改粉量或比例时自动计算水量
      if (!isEspresso && (key === 'coffee' || key === 'ratio')) {
        const water = calculateWater(newValues.coffee, newValues.ratio);
        if (water) newValues.water = water;
      }

      setEditingValues(newValues);

      // 构建方案参数
      const updatedMethod: Method = {
        ...method,
        params: editMethodParams(effectiveParams, key, newValues, isEspresso),
      };
      setEffectiveParams(updatedMethod.params);

      if (persistOverrides) {
        const methodId = method.id || method.name;
        void setMethodParamOverride(selectedEquipment, methodId, {
          coffee: updatedMethod.params.coffee,
          water: isEspresso
            ? (updatedMethod.params.liquidWeight ?? updatedMethod.params.water)
            : updatedMethod.params.water,
          ratio: updatedMethod.params.ratio,
          grindSize: updatedMethod.params.grindSize,
          temp: updatedMethod.params.temp,
          extractionTime:
            isEspresso && updatedMethod.params.extractionTime !== undefined
              ? updatedMethod.params.extractionTime
              : undefined,
        });
      }

      onParamsChange(updatedMethod);
    },
    [
      findMethod,
      selectedMethod,
      editingValues,
      effectiveParams,
      isEspresso,
      persistOverrides,
      selectedEquipment,
      setMethodParamOverride,
      onParamsChange,
    ]
  );

  // 渲染参数输入框
  const renderInput = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    unit?: string,
    width = 'w-12',
    prefix?: string
  ) => (
    <div className="flex items-center">
      <label className="w-14 shrink-0 text-xs font-medium text-neutral-500 dark:text-neutral-400">
        {label}:
      </label>
      <div className="flex items-center">
        {prefix && (
          <span className="mr-0.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {prefix}
          </span>
        )}
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={e => onChange(e.target.value)}
          className={`${width} rounded-sm border border-neutral-300 bg-white px-1 py-0.5 text-left text-xs font-medium text-neutral-800 focus:ring-1 focus:ring-neutral-500 focus:outline-hidden dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100`}
        />
        {unit && (
          <span className="ml-0.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {unit}
          </span>
        )}
      </div>
    </div>
  );

  // 渲染参数显示
  const renderDisplay = (label: string, value: string) => (
    <div key={label} className="flex items-center">
      <span className="w-14 text-xs font-medium">{label}:</span>
      <span className="text-xs font-medium">{value || '-'}</span>
    </div>
  );

  const renderSkipMethod = () => {
    return (
      <div className="group relative">
        <div
          className="group relative cursor-pointer border-l border-neutral-200/50 pl-6 dark:border-neutral-800/50"
          onClick={handleSkipMethodClick}
        >
          <div className="flex items-baseline justify-between">
            <div className="flex items-center gap-1">
              <h3 className="truncate text-xs font-medium tracking-wider text-neutral-800 dark:text-neutral-100">
                不使用方案
              </h3>
            </div>
          </div>

          <div className="mt-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">
            跳过方案选择
          </div>
        </div>
      </div>
    );
  };

  // 渲染方案
  const renderMethod = (method: Method) => {
    const methodId = method.id || method.name;
    const isSelected =
      selectedMethod === methodId || selectedMethod === method.name;
    const override = getOverride(methodId);

    // 显示参数：优先使用覆盖值（包括空字符串）
    const displayParams = override
      ? {
          coffee: override.coffee ?? method.params.coffee,
          water: override.water ?? method.params.water,
          ratio: override.ratio ?? method.params.ratio,
          grindSize: override.grindSize ?? method.params.grindSize,
          temp: override.temp ?? method.params.temp,
        }
      : method.params;

    return (
      <div key={methodId} className="group relative">
        <div
          ref={isSelected ? selectedMethodElementRef : undefined}
          className={`group relative border-l ${
            isSelected
              ? 'border-neutral-800/50 dark:border-white'
              : 'border-neutral-200/50 dark:border-neutral-800/50'
          } cursor-pointer pl-6`}
          onClick={() => handleMethodClick(methodId)}
        >
          {isSelected && (
            <div className="absolute top-0 -left-px h-full w-px bg-neutral-800 dark:bg-white" />
          )}

          <div className="flex items-baseline justify-between">
            <div className="flex items-center gap-1">
              <h3 className="truncate text-xs font-medium tracking-wider text-neutral-800 dark:text-neutral-100">
                {method.name}
              </h3>
              {isSelected &&
                ((persistOverrides && override != null) ||
                  JSON.stringify(effectiveParams) !==
                    JSON.stringify(method.params)) && (
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      handleResetParams(method);
                    }}
                    className="text-xs font-medium text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
                  >
                    [还原]
                  </button>
                )}
            </div>
          </div>

          {!isSelected ? (
            <div className="mt-1.5 space-y-0.5 text-neutral-500 dark:text-neutral-400">
              {isEspresso ? (
                <>
                  {getEspressoParamRows(method, override).map(row =>
                    renderDisplay(row.label, row.value)
                  )}
                </>
              ) : (
                <>
                  {renderDisplay('咖啡粉', displayParams.coffee)}
                  {renderDisplay('粉水比', displayParams.ratio)}
                  {renderDisplay('研磨度', displayParams.grindSize)}
                  {renderDisplay('水温', displayParams.temp || '-')}
                </>
              )}
            </div>
          ) : (
            <div
              className="mt-2 border-t border-dashed border-neutral-200/50 pt-2 dark:border-neutral-700"
              onClick={e => e.stopPropagation()}
            >
              <div className="space-y-2">
                {renderInput(
                  '咖啡粉',
                  editingValues?.coffee ?? '',
                  v => updateParam('coffee', v),
                  'g'
                )}
                {isEspresso ? (
                  <>
                    <div className="flex items-center">
                      <label className="w-14 shrink-0 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                        研磨度:
                      </label>
                      <GrindSizeInput
                        value={editingValues?.grindSize ?? ''}
                        onChange={v => updateParam('grindSize', v)}
                        className="flex items-center"
                        inputClassName="min-w-12 rounded-sm border border-neutral-300 bg-white px-1 py-0.5 text-left text-xs font-medium text-neutral-800 focus:ring-1 focus:ring-neutral-500 focus:outline-hidden dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                        autoWidth
                        dropdownPlacement="right"
                      />
                    </div>
                    {renderInput(
                      '萃取时长',
                      editingValues?.time ?? '',
                      v => updateParam('time', v),
                      's'
                    )}
                    {renderInput(
                      '液重',
                      editingValues?.water ?? '',
                      v => updateParam('water', v),
                      'g'
                    )}
                  </>
                ) : (
                  <>
                    {renderInput(
                      '粉水比',
                      editingValues?.ratio ?? '',
                      v => updateParam('ratio', v),
                      undefined,
                      'w-10',
                      '1:'
                    )}
                    <div className="flex items-center">
                      <label className="w-14 shrink-0 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                        研磨度:
                      </label>
                      <GrindSizeInput
                        value={editingValues?.grindSize ?? ''}
                        onChange={v => updateParam('grindSize', v)}
                        className="flex items-center"
                        inputClassName="min-w-12 rounded-sm border border-neutral-300 bg-white px-1 py-0.5 text-left text-xs font-medium text-neutral-800 focus:ring-1 focus:ring-neutral-500 focus:outline-hidden dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                        autoWidth
                        dropdownPlacement="right"
                      />
                    </div>
                    {renderInput(
                      '水温',
                      editingValues?.temp ?? '',
                      v => updateParam('temp', v),
                      '°C'
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const hasMethods =
    filteredCustomMethods.length > 0 || filteredCommonMethods.length > 0;
  const showDivider =
    filteredCustomMethods.length > 0 && filteredCommonMethods.length > 0;

  return (
    <div className="py-3">
      {!selectedEquipment ? (
        <div className="border-l border-neutral-200/50 pl-6 text-xs text-neutral-500 dark:border-neutral-800/50 dark:text-neutral-400">
          请先选择器具
        </div>
      ) : !hasMethods ? (
        <div className="border-l border-neutral-200/50 pl-6 text-xs text-neutral-500 dark:border-neutral-800/50 dark:text-neutral-400">
          {query
            ? '没有找到匹配的方案'
            : allowCreate
              ? '暂无方案，点击下方“搜索与新建”添加'
              : '没有可用方案，请前往设置中的“器具和方案”添加'}
        </div>
      ) : (
        <div className="space-y-5">
          {showSkipOption && !query && renderSkipMethod()}
          {filteredCustomMethods.map(renderMethod)}
          {showDivider && (
            <div className="flex items-center py-3">
              <div className="h-px grow bg-neutral-200 dark:bg-neutral-800" />
              <span className="px-2 text-xs text-neutral-500 dark:text-neutral-400">
                通用方案
              </span>
              <div className="h-px grow bg-neutral-200 dark:bg-neutral-800" />
            </div>
          )}
          {filteredCommonMethods.map(renderMethod)}
        </div>
      )}
      {canCreate && (
        <button
          type="button"
          onClick={handleCreate}
          disabled={isCreating || !methodsInitialized}
          className="mt-5 w-full border-l border-neutral-200/50 pl-6 text-left text-xs text-neutral-800 disabled:opacity-40 dark:border-neutral-800/50 dark:text-neutral-100"
        >
          <span className="block font-medium break-words">
            {isCreating ? '正在创建…' : `新建「${query}」`}
          </span>
          <span className="mt-1.5 block text-neutral-500 dark:text-neutral-400">
            无步骤方案，创建后可填写冲煮参数
          </span>
        </button>
      )}
    </div>
  );
};

export default MethodSelector;
