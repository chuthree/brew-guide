import { useState, useCallback, useRef } from 'react';
import type { Method } from '@/lib/core/config';
import { CoffeeBean } from '@/types/app';
import {
  saveCustomMethod as apiSaveCustomMethod,
  deleteCustomMethod as apiDeleteCustomMethod,
  useCustomMethodStore,
} from '@/lib/stores/customMethodStore';
import { useCustomEquipmentStore } from '@/lib/stores/customEquipmentStore';
import { NavigationOptions, BREWING_STEP_TABS } from '../brewing/constants';
import {
  getMainTabPreference,
  saveMainTabPreference,
} from '@/lib/navigation/navigationCache';
import {
  getEquipmentById,
  getEquipmentIdByName,
} from '@/lib/utils/equipmentUtils';
import { MethodType } from '@/lib/types/method';
import { useEquipmentStore } from '@/lib/stores/equipmentStore';

// 定义标签类型
export type TabType = '咖啡豆' | '方案' | '注水' | '记录';

// 添加新的主导航类型
export type MainTabType = '冲煮' | '笔记' | '咖啡豆';

// 修改冲煮步骤类型
export type BrewingStep = 'coffeeBean' | 'method' | 'brewing' | 'notes';

export interface CoffeeBeanSelectionOptions {
  createdFromSearch?: boolean;
}

export interface Step {
  title: string;
  description?: string;
  methodId?: string;
  isCustom?: boolean;
  items?: string[];
  note?: string;
  time?: number;
  duration?: number; // 新格式：阶段用时
  pourTime?: number;
  water?: string;
  displayWater?: {
    independent: string;
    cumulative: string;
  };
  detail?: string;
  pourType?: string;
  valveStatus?: 'open' | 'closed';
  originalIndex?: number;
  type?: 'pour' | 'wait';
  startTime?: number;
  endTime?: number;
  isCommonMethod?: boolean;
  methodIndex?: number;
  isDivider?: boolean;
  dividerText?: string;
  defaultCollapsed?: boolean;
  isNoStageMethod?: boolean;
}

export interface Content {
  咖啡豆: {
    steps: Step[];
  };
  方案: {
    steps: Step[];
    type: 'common' | 'custom';
  };
  注水: {
    steps: Step[];
  };
  记录: {
    steps: Step[];
  };
}

export function useBrewingState(initialBrewingStep?: BrewingStep) {
  // 添加主导航状态 - 从缓存中加载上次选择的主标签页
  const [activeMainTab, setActiveMainTab] = useState<MainTabType>(() => {
    // 在客户端运行时从缓存加载，服务器端渲染时使用默认值
    if (typeof window !== 'undefined') {
      return getMainTabPreference();
    }
    return '冲煮';
  });
  // 修改默认步骤为方案或传入的参数
  const [activeBrewingStep, setActiveBrewingStep] = useState<BrewingStep>(
    initialBrewingStep || 'method'
  );
  const [activeTab, setActiveTab] = useState<TabType>(
    initialBrewingStep === 'coffeeBean' ? '咖啡豆' : '方案'
  );

  // 添加咖啡豆选择状态
  const [selectedCoffeeBean, setSelectedCoffeeBean] = useState<string | null>(
    null
  );
  const [selectedCoffeeBeanData, setSelectedCoffeeBeanData] =
    useState<CoffeeBean | null>(null);
  const [
    selectedCoffeeBeanCreatedFromSearch,
    setSelectedCoffeeBeanCreatedFromSearch,
  ] = useState(false);

  const selectedEquipment = useEquipmentStore(state => state.selectedEquipment);
  const setSelectedEquipment = useEquipmentStore(
    state => state.setSelectedEquipment
  );

  const [selectedMethod, setSelectedMethod] = useState<Method | null>(null);
  const [currentBrewingMethod, setCurrentBrewingMethod] =
    useState<Method | null>(null);

  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [currentStage, setCurrentStage] = useState(-1);
  const [showHistory, setShowHistory] = useState(false);
  const [showComplete, setShowComplete] = useState(false);

  const [preferredMethodType, setMethodType] = useState<MethodType>('common');

  const [countdownTime, setCountdownTime] = useState<number | null>(null);
  const [isPourVisualizerPreloaded] = useState(false);
  const customMethods = useCustomMethodStore(state => state.methodsByEquipment);
  const customEquipments = useCustomEquipmentStore(state => state.equipments);
  const customMethodsOnly = customEquipments.some(
    item => item.id === selectedEquipment && item.animationType === 'custom'
  );
  const methodType: MethodType = customMethodsOnly
    ? 'custom'
    : preferredMethodType;

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [editingMethod, setEditingMethod] = useState<Method | undefined>(
    undefined
  );
  // 添加导入方案表单状态
  const [showImportForm, setShowImportForm] = useState(false);

  // 在PourOverRecipes组件的开头添加前一个标签的引用
  const prevMainTabRef = useRef<MainTabType | null>(null);

  // 简化的步骤导航函数 - 使用统一的导航管理
  const navigateToStep = useCallback(
    (step: BrewingStep, options?: NavigationOptions) => {
      const { force = false } = options || {};

      // 检查计时器状态
      if (isTimerRunning && !showComplete && !force) {
        return false;
      }

      // 检查前置条件
      if (!force) {
        switch (step) {
          case 'brewing':
            if (!selectedMethod) return false;
            break;
          case 'notes':
            if (!showComplete) return false;
            break;
        }
      }

      // 同一次导航完成主标签和步骤切换，不递归调用捕获旧标签的回调。
      if (activeMainTab !== '冲煮') {
        saveMainTabPreference('冲煮');
        setActiveMainTab('冲煮');
        setShowHistory(false);
      }

      // 设置步骤和标签
      setActiveBrewingStep(step);
      setActiveTab(BREWING_STEP_TABS[step]);

      // 如果跳转到记录步骤，清理替代头部状态
      if (step === 'notes') {
        window.dispatchEvent(new CustomEvent('clearAlternativeHeader'));
      }

      return true;
    },
    [activeMainTab, isTimerRunning, showComplete, selectedMethod]
  );

  // 简化的重置函数
  const resetBrewingState = useCallback(
    (preserveMethod = false) => {
      setSelectedCoffeeBeanCreatedFromSearch(false);

      if (preserveMethod && selectedMethod) {
        navigateToStep('brewing');
      } else {
        navigateToStep('method');
      }
    },
    [navigateToStep, selectedMethod]
  );

  // 简化的器具选择处理
  const handleEquipmentSelect = useCallback(
    (equipmentName: string) => {
      // 切换到冲煮标签
      if (activeMainTab !== '冲煮') {
        saveMainTabPreference('冲煮');
        setActiveMainTab('冲煮');
        setShowHistory(false);
      }

      // 如果冲煮已完成，重置状态
      if (showComplete) {
        resetBrewingState(true);
        window.dispatchEvent(new CustomEvent('brewing:reset'));
      }

      // 设置器具 - 使用统一工具函数
      const equipment =
        getEquipmentById(equipmentName, customEquipments)?.id ??
        getEquipmentIdByName(equipmentName, customEquipments);
      setSelectedEquipment(equipment);

      // 重置方案状态
      setSelectedMethod(null);
      setCurrentBrewingMethod(null);
      setMethodType('common');

      // 导航到方案步骤
      setActiveTab('方案');
      setActiveBrewingStep('method');

      return equipmentName;
    },
    [
      activeMainTab,
      showComplete,
      resetBrewingState,
      customEquipments,
      setSelectedEquipment,
    ]
  );

  // 简化的自定义方案保存
  const handleSaveCustomMethod = useCallback(
    async (method: Method) => {
      try {
        if (!selectedEquipment) throw new Error('未选择设备');

        // 检查是否是从通用方案创建的新方案
        const methodWithFlags = method as Method & {
          _isFromCommonMethod?: boolean;
          _originalCommonMethod?: Method;
        };
        const isFromCommonMethod = methodWithFlags._isFromCommonMethod;

        // 清理临时标记
        const cleanMethod = { ...method };
        delete (
          cleanMethod as Method & {
            _isFromCommonMethod?: boolean;
            _originalCommonMethod?: Method;
          }
        )._isFromCommonMethod;
        delete (
          cleanMethod as Method & {
            _isFromCommonMethod?: boolean;
            _originalCommonMethod?: Method;
          }
        )._originalCommonMethod;

        // 如果是从通用方案创建的，不传递 editingMethod（作为新方案保存）
        // 如果是编辑现有自定义方案，传递 editingMethod
        const editingMethodToPass = isFromCommonMethod
          ? undefined
          : editingMethod;

        const savedMethod = await apiSaveCustomMethod(
          selectedEquipment,
          cleanMethod,
          editingMethodToPass
        );
        setSelectedMethod(savedMethod);

        // 不再在这里自动关闭表单，让模态框通过历史栈管理自己控制
        // setShowCustomForm(false);
        // setEditingMethod(undefined);

        // 如果是从通用方案创建的新方案，显示成功提示
        if (isFromCommonMethod) {
          const { showToast } =
            await import('@/components/common/feedback/LightToast');
          showToast({
            type: 'success',
            title: '已保存通用方案到自定义列表',
            duration: 2000,
          });
        }
      } catch (error) {
        console.error('保存方案失败:', error);
        throw error;
      }
    },
    [selectedEquipment, editingMethod]
  );

  // 编辑自定义方案
  const handleEditCustomMethod = useCallback((method: Method) => {
    setEditingMethod(method);
    setShowCustomForm(true);
  }, []);

  // 删除自定义方案（不含确认，由调用方处理）
  const handleDeleteCustomMethod = useCallback(
    async (method: Method) => {
      try {
        const methodId = method.id || method.name;
        await apiDeleteCustomMethod(selectedEquipment!, methodId);

        if (selectedMethod?.id === method.id) {
          setSelectedMethod(null);
        }
      } catch (error) {
        console.error('删除方案失败:', error);
        alert('删除方案失败，请重试');
      }
    },
    [selectedEquipment, selectedMethod]
  );

  // 隐藏通用方案（不含确认，由调用方处理）
  const handleHideMethod = useCallback(
    async (method: Method) => {
      if (!selectedEquipment) return;

      try {
        const { useSettingsStore } = await import('@/lib/stores/settingsStore');

        // 隐藏方案
        const methodId = method.id || method.name;
        await useSettingsStore
          .getState()
          .hideMethod(selectedEquipment, methodId);

        // 显示提示
        const { showToast } =
          await import('@/components/common/feedback/LightToast');
        showToast({
          type: 'success',
          title: '已隐藏方案',
          duration: 2000,
        });

        // 触发重新加载以更新显示
        window.dispatchEvent(new CustomEvent('settingsChanged'));
      } catch (error) {
        console.error('隐藏方案失败:', error);
        alert('隐藏方案失败，请重试');
      }
    },
    [selectedEquipment]
  );

  // 简化咖啡豆选择处理
  const handleCoffeeBeanSelect = useCallback(
    (
      beanId: string | null,
      bean: CoffeeBean | null,
      options: CoffeeBeanSelectionOptions = {}
    ) => {
      setSelectedCoffeeBean(beanId);
      setSelectedCoffeeBeanData(bean);
      setSelectedCoffeeBeanCreatedFromSearch(
        Boolean(beanId && options.createdFromSearch)
      );
      setActiveBrewingStep('method');
      setActiveTab('方案');
    },
    []
  );

  return {
    // 主要状态
    activeMainTab,
    setActiveMainTab,
    activeBrewingStep,
    setActiveBrewingStep,
    activeTab,
    setActiveTab,

    // 选择状态
    selectedEquipment,
    setSelectedEquipment,
    selectedMethod,
    setSelectedMethod,
    currentBrewingMethod,
    setCurrentBrewingMethod,
    selectedCoffeeBean,
    setSelectedCoffeeBean,
    selectedCoffeeBeanData,
    setSelectedCoffeeBeanData,
    selectedCoffeeBeanCreatedFromSearch,

    // 计时状态
    isTimerRunning,
    setIsTimerRunning,
    currentStage,
    setCurrentStage,
    showComplete,
    setShowComplete,
    countdownTime,
    setCountdownTime,

    // 界面状态
    showHistory,
    setShowHistory,
    methodType,
    customMethodsOnly,
    setMethodType,
    showCustomForm,
    setShowCustomForm,
    editingMethod,
    setEditingMethod,
    showImportForm,
    setShowImportForm,

    // 数据
    customMethods,
    customEquipments,
    prevMainTabRef,
    isPourVisualizerPreloaded,

    // 处理函数
    resetBrewingState,
    handleEquipmentSelect,
    handleCoffeeBeanSelect,
    handleSaveCustomMethod,
    handleEditCustomMethod,
    handleDeleteCustomMethod,
    handleHideMethod,
    navigateToStep,
  };
}
