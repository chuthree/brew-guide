'use client';

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import ActionDrawer from '@/components/common/ui/ActionDrawer';
import {
  clearCoffeeBeanFormDraftSession,
  hasCoffeeBeanFormDraftContent,
  loadCoffeeBeanFormDraftSession,
  saveCoffeeBeanFormDraftSession,
} from '../Detail/coffeeBeanFormDraft';
import { ExtendedCoffeeBean, BlendComponent, Step, StepConfig } from './types';
import BasicInfo from './components/BasicInfo';
import DetailInfo from './components/DetailInfo';
import FlavorInfo from './components/FlavorInfo';
import {
  autofillBlendComponentsFromName,
  useBlendComponentSuggestions,
} from './hooks/useBlendComponentSuggestions';
import {
  addCustomPreset,
  DEFAULT_ORIGINS,
  DEFAULT_ESTATES,
  DEFAULT_PROCESSES,
  DEFAULT_VARIETIES,
  type BlendPresetKey,
} from './constants';
import { defaultSettings } from '@/components/settings/Settings';
import {
  ImageProcessingError,
  BEAN_IMAGE_COMPRESSION_OPTIONS,
  processImageFile,
} from '@/lib/images/imageProcessing';
import {
  getDefaultFlavorPeriodByRoastLevelSync,
  normalizeFlavorPeriodDay,
} from '@/lib/utils/flavorPeriodUtils';
import { modalHistory } from '@/lib/hooks/useModalHistory';
import { useCoffeeBeanImage } from '@/lib/hooks/useCoffeeBeanImage';
import { inferBeanType } from '@/lib/utils/beanTypeInference';
import { useRoasterLogo, useSettingsStore } from '@/lib/stores/settingsStore';
import {
  getBeanRoasterName,
  getCoffeeBeanRoasterSuggestions,
  prepareCoffeeBeanRoasterFieldsForFormDraft,
  prepareCoffeeBeanRoasterFieldsForSave,
  normalizeDelimitedTextList,
  updateBlendComponentsDelimitedField,
} from '@/lib/utils/coffeeBeanUtils';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import { getCapacityChangeUpdates } from '@/lib/coffee-beans/capacityAdjustment';
import {
  getEnabledBeanFieldIds,
  getVisibleBeanFieldIds,
  resolveBeanFieldConfig,
} from '@/lib/coffee-beans/beanFields';

interface CoffeeBeanFormProps {
  onSave: (
    bean: Omit<ExtendedCoffeeBean, 'id' | 'timestamp'>
  ) => Promise<boolean>;
  onClose: () => void;
  initialBean?: ExtendedCoffeeBean;
  /** 步骤变化回调，用于同步历史栈 */
  onStepChange?: (step: number) => void;
  /** 初始豆子状态（生豆/熟豆），用于新建时自动设置 */
  initialBeanState?: 'green' | 'roasted';
  /** 当前是否处于“生豆转熟豆”烘焙流程（来源生豆ID） */
  roastingSourceBeanId?: string | null;
  /** 识别时使用的原始图片 base64（用于在表单中显示） */
  recognitionImage?: string | null;
}

// 暴露给父组件的方法
export interface CoffeeBeanFormHandle {
  goToStep: (step: number) => void;
  requestClose: () => void;
}

const steps: StepConfig[] = [
  { id: 'basic', label: '基本信息' },
  { id: 'detail', label: '详细信息' },
  { id: 'flavor', label: '风味描述' },
];

const getTodayLocalDateString = () => {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const isRoastingDraft = (
  bean: Omit<ExtendedCoffeeBean, 'id' | 'timestamp'>,
  roastingSourceBeanId?: string | null
) => {
  return (
    !!roastingSourceBeanId &&
    bean.beanState === 'roasted' &&
    bean.sourceGreenBeanId === roastingSourceBeanId
  );
};

const isValidBeanType = (beanType: ExtendedCoffeeBean['beanType']) => {
  return (
    beanType === 'filter' || beanType === 'espresso' || beanType === 'omni'
  );
};

const isBeanReadyToSave = (
  bean: Omit<ExtendedCoffeeBean, 'id' | 'timestamp'>
) => {
  return (
    typeof bean.name === 'string' &&
    bean.name.trim() !== '' &&
    isValidBeanType(bean.beanType)
  );
};

const createEmptyBeanDraft = (
  initialBeanState?: 'green' | 'roasted'
): Omit<ExtendedCoffeeBean, 'id' | 'timestamp'> => ({
  name: '',
  capacity: '',
  remaining: '',
  roastLevel: '',
  roastDate: '',
  flavor: [],
  price: '',
  beanType: 'filter',
  notes: '',
  startDay: undefined,
  endDay: undefined,
  blendComponents: [],
  beanState: initialBeanState || 'roasted',
  purchaseDate:
    initialBeanState === 'green' ? getTodayLocalDateString() : undefined,
});

const createInitialBeanDraft = ({
  initialBean,
  initialBeanState,
  roastingSourceBeanId,
  roasterFieldEnabled,
}: {
  initialBean?: ExtendedCoffeeBean;
  initialBeanState?: 'green' | 'roasted';
  roastingSourceBeanId?: string | null;
  roasterFieldEnabled: boolean;
}): Omit<ExtendedCoffeeBean, 'id' | 'timestamp'> => {
  if (!initialBean) {
    return createEmptyBeanDraft(initialBeanState);
  }

  const { id: _id, timestamp: _timestamp, ...beanData } = initialBean;
  const preparedBeanData = prepareCoffeeBeanRoasterFieldsForFormDraft(
    beanData,
    { roasterFieldEnabled }
  );

  if (!preparedBeanData.beanType) {
    preparedBeanData.beanType = 'filter';
  }

  if (isRoastingDraft(preparedBeanData, roastingSourceBeanId)) {
    preparedBeanData.roastLevel = '';
    preparedBeanData.startDay = undefined;
    preparedBeanData.endDay = undefined;
  }

  return preparedBeanData;
};

const getFlavorPeriodForBeanDraft = (
  bean: Omit<ExtendedCoffeeBean, 'id' | 'timestamp'>,
  roastLevelOverride?: string
) => {
  const currentRoastLevel = roastLevelOverride || bean.roastLevel || '';

  try {
    const currentSettings = useSettingsStore.getState().settings;
    const customFlavorPeriod =
      currentSettings.customFlavorPeriod || defaultSettings.customFlavorPeriod;
    const roasterName = getBeanRoasterName(bean) || undefined;

    return getDefaultFlavorPeriodByRoastLevelSync(
      currentRoastLevel,
      customFlavorPeriod,
      roasterName
    );
  } catch (error) {
    console.error('获取自定义赏味期设置失败，使用默认值:', error);
    return getDefaultFlavorPeriodByRoastLevelSync(currentRoastLevel);
  }
};

const CoffeeBeanForm = forwardRef<CoffeeBeanFormHandle, CoffeeBeanFormProps>(
  (
    {
      onSave,
      onClose,
      initialBean,
      onStepChange,
      initialBeanState,
      roastingSourceBeanId,
      recognitionImage,
    },
    ref
  ) => {
    // 当前步骤状态
    const [currentStep, setCurrentStep] = useState<Step>('basic');
    const inputRef = useRef<HTMLInputElement>(null);
    const canSaveDraft = !initialBean && !roastingSourceBeanId;
    const [roasterFieldEnabled] = useState(
      () => !!useSettingsStore.getState().settings.roasterFieldEnabled
    );
    const [isDraftExitOpen, setIsDraftExitOpen] = useState(false);
    const draftFinishedRef = useRef(false);
    const [emptyDraft] = useState(() => createEmptyBeanDraft(initialBeanState));
    const [restoredDraft] = useState(() =>
      canSaveDraft ? loadCoffeeBeanFormDraftSession()?.bean : undefined
    );

    // 添加一个状态来跟踪正在编辑的剩余容量输入
    const [editingRemaining, setEditingRemaining] = useState<string | null>(
      null
    );

    // 添加拼配成分状态
    const [blendComponents, setBlendComponents] = useState<BlendComponent[]>(
      () => {
        const components = (initialBean || restoredDraft)?.blendComponents;
        if (components?.length) {
          return components;
        }

        // 如果没有拼配成分，创建一个空的成分用于单品豆
        // （移除了旧的 origin/process/variety 字段兼容性代码）

        // 默认创建一个空成分
        return [
          {
            origin: '',
            country: '',
            region: '',
            estate: '',
            processingStation: '',
            altitude: '',
            process: '',
            batch: '',
            variety: '',
          },
        ];
      }
    );
    // 保留本次编辑开始时已有值的字段，清空后也能在保存前重新填写。
    const [initialBlendComponents] = useState(() =>
      blendComponents.map(component => ({ ...component }))
    );
    const blendComponentNameAutofillRef = useRef<BlendComponent[]>([]);

    const [bean, setBean] = useState<
      Omit<ExtendedCoffeeBean, 'id' | 'timestamp'>
    >(() => {
      const draft = createInitialBeanDraft({
        initialBean,
        initialBeanState,
        roastingSourceBeanId,
        roasterFieldEnabled,
      });

      if (restoredDraft) {
        return prepareCoffeeBeanRoasterFieldsForFormDraft(
          { ...draft, ...restoredDraft, name: restoredDraft.name || '' },
          { roasterFieldEnabled }
        );
      }

      // Recognition applies the image setting before the first save. Keep that
      // decision here; recognitionImage remains available for manual selection.
      return draft;
    });

    const hasDraftContent =
      canSaveDraft &&
      hasCoffeeBeanFormDraftContent({ ...bean, blendComponents }, emptyDraft);

    // 持续保存快照，切后台或刷新时也能恢复；明确离开或保存成功后清除。
    useEffect(() => {
      if (!canSaveDraft || draftFinishedRef.current) return;
      if (hasDraftContent) {
        saveCoffeeBeanFormDraftSession({
          version: 1,
          bean: { ...bean, blendComponents },
          updatedAt: Date.now(),
        });
      } else {
        clearCoffeeBeanFormDraftSession();
      }
    }, [bean, blendComponents, canSaveDraft, hasDraftContent]);

    const completeClose = useCallback(
      (preserveDraft = false) => {
        draftFinishedRef.current = true;
        if (canSaveDraft && !preserveDraft) clearCoffeeBeanFormDraftSession();
        setIsDraftExitOpen(false);
        modalHistory.closeAllByPrefix('bean-form');
        onClose();
      },
      [canSaveDraft, onClose]
    );

    const requestClose = () => {
      if (hasDraftContent && !draftFinishedRef.current) {
        // 系统返回已弹出首步历史，补回后取消退出仍能正常返回。
        if (!modalHistory.isOpen('bean-form')) {
          modalHistory.pushStep(
            'bean-form',
            1,
            step => {
              setCurrentStep(steps[step - 1].id);
              onStepChange?.(step);
            },
            requestClose
          );
        }
        setIsDraftExitOpen(true);
      } else {
        completeClose();
      }
    };

    const cancelDraftExit = useCallback(() => setIsDraftExitOpen(false), []);
    const discardDraft = useCallback(() => completeClose(), [completeClose]);
    const saveDraftAndClose = useCallback(
      () => completeClose(true),
      [completeClose]
    );

    // 定义额外的状态来跟踪风味标签输入
    const [flavorInput, setFlavorInput] = useState('');

    // 获取设置和所有咖啡豆用于烘焙商建议
    const settings = useSettingsStore(state => state.settings);
    const enabledBlendComponentFields = getEnabledBeanFieldIds(
      resolveBeanFieldConfig(settings)
    );
    const visibleBlendComponentFields = getVisibleBeanFieldIds(
      resolveBeanFieldConfig(settings),
      [...initialBlendComponents, ...blendComponents]
    );
    const allBeans = useCoffeeBeanStore(state => state.beans);

    const roasterSuggestions = React.useMemo(() => {
      return getCoffeeBeanRoasterSuggestions(
        allBeans,
        roasterFieldEnabled
      );
    }, [allBeans, roasterFieldEnabled]);
    const blendComponentSuggestions = useBlendComponentSuggestions();

    const roasterLogoName = React.useMemo(() => {
      // 根据是否启用独立烘焙商字段决定如何获取烘焙商名称
      // 启用独立输入时：只从 roaster 字段获取
      // 关闭独立输入时：从名称中提取
      return getBeanRoasterName(bean) || null;
    }, [bean.name, bean.roaster]);

    // 烘焙商图标仅用于显示，不存储到咖啡豆数据
    const roasterLogo = useRoasterLogo(roasterLogoName);
    const storedImage = useCoffeeBeanImage(initialBean?.id, {
      mode: 'original',
    });
    const storedBackImage = useCoffeeBeanImage(initialBean?.id, {
      mode: 'original',
      side: 'back',
    });

    // 自动聚焦输入框
    useEffect(() => {
      if (currentStep === 'basic' && inputRef.current) {
        inputRef.current.focus();
      }
    }, [currentStep]);

    // 验证剩余容量，确保不超过总容量（失焦时再次验证）
    const validateRemaining = useCallback(() => {
      setEditingRemaining(null);

      if (bean.capacity && bean.remaining) {
        const capacityNum = parseFloat(bean.capacity);
        const remainingNum = parseFloat(bean.remaining);

        if (
          !isNaN(capacityNum) &&
          !isNaN(remainingNum) &&
          remainingNum > capacityNum
        ) {
          setBean(prev => ({
            ...prev,
            remaining: bean.capacity,
          }));
        }
      }
    }, [bean.capacity, bean.remaining]);

    // 处理总量失焦时的同步逻辑（现在主要逻辑在BasicInfo组件中处理）
    const handleCapacityBlur = useCallback(() => {
      // 预留给其他可能的失焦处理逻辑
    }, []);

    // 处理容量变化并智能推断咖啡豆类型
    // 只在新建模式下自动推断，编辑模式保持用户原有选择
    const handleCapacityChangeForTypeInference = useCallback(
      (capacity: string) => {
        // 只在新建模式下进行自动推断
        if (initialBean) return;

        // 如果用户已选择全能，不再自动推断
        if (bean.beanType === 'omni') return;

        const type = inferBeanType(capacity);
        if (type) {
          setBean(prev => ({ ...prev, beanType: type }));
        }
      },
      [initialBean, bean.beanType]
    );

    // 获取当前步骤索引
    const getCurrentStepIndex = () => {
      return steps.findIndex(step => step.id === currentStep);
    };

    // 暴露给父组件的方法
    useImperativeHandle(ref, () => ({
      requestClose,
      // 直接跳转到指定步骤
      goToStep: (step: number) => {
        if (step >= 1 && step <= steps.length) {
          setCurrentStep(steps[step - 1].id);
        }
      },
    }));

    // 下一步
    const handleNextStep = () => {
      validateRemaining();

      const currentIndex = getCurrentStepIndex();
      if (currentIndex < steps.length - 1) {
        const nextStep = currentIndex + 2; // 步骤号从 1 开始
        setCurrentStep(steps[currentIndex + 1].id);
        // 通知父组件步骤变化，让它推入新历史
        onStepChange?.(nextStep);
      } else {
        handleSubmit();
      }
    };

    // 上一步/返回 - 通过历史栈管理
    const handleBack = () => {
      validateRemaining();
      if (currentStep === 'basic') {
        requestClose();
        return;
      }
      // 使用历史栈的 back()，这会触发 onStepChange 或 onClose
      modalHistory.back();
    };

    // 添加风味标签
    const handleAddFlavor = (flavorValue?: string) => {
      const value = flavorValue || flavorInput;
      const nextFlavors = normalizeDelimitedTextList(value);
      if (nextFlavors.length === 0) return;

      setBean(prev => ({
        ...prev,
        flavor: Array.from(new Set([...(prev.flavor || []), ...nextFlavors])),
      }));
      if (!flavorValue) setFlavorInput('');
    };

    // 移除风味标签
    const handleRemoveFlavor = (flavor: string) => {
      setBean(prev => ({
        ...prev,
        flavor: prev.flavor?.filter((f: string) => f !== flavor) || [],
      }));
    };

    // 根据烘焙度自动设置赏味期参数
    const autoSetFlavorPeriod = useCallback(
      (roastLevelOverride?: string) => {
        const { startDay, endDay } = getFlavorPeriodForBeanDraft(
          bean,
          roastLevelOverride
        );

        setBean(prev => ({
          ...prev,
          startDay: startDay || undefined,
          endDay: endDay || undefined,
          isFrozen: false,
        }));
      },
      [bean]
    );

    // 处理输入变化
    const handleInputChange =
      (field: keyof Omit<ExtendedCoffeeBean, 'id' | 'timestamp'>) =>
      (value: string) => {
        const safeValue = String(value || '');

        if (field === 'startDay' || field === 'endDay') {
          const day = normalizeFlavorPeriodDay(safeValue);

          setBean(prev => ({
            ...prev,
            [field]: day || undefined,
          }));
        } else if (field === 'capacity') {
          // 修改正则表达式以允许小数点
          const numericValue = safeValue.replace(/[^0-9.]/g, '');

          // 确保只有一个小数点
          const dotCount = (numericValue.match(/\./g) || []).length;
          let sanitizedValue =
            dotCount > 1
              ? numericValue.substring(0, numericValue.lastIndexOf('.'))
              : numericValue;

          // 限制小数点后只能有一位数字
          const dotIndex = sanitizedValue.indexOf('.');
          if (dotIndex !== -1 && dotIndex < sanitizedValue.length - 2) {
            sanitizedValue = sanitizedValue.substring(0, dotIndex + 2);
          }

          setBean(prev => ({
            ...prev,
            ...getCapacityChangeUpdates(
              prev.capacity,
              prev.remaining,
              sanitizedValue,
              !isRoastingDraft(prev, roastingSourceBeanId)
            ),
          }));
          setEditingRemaining(null);
        } else if (field === 'remaining') {
          // 修改正则表达式以允许小数点
          const numericValue = safeValue.replace(/[^0-9.]/g, '');

          // 确保只有一个小数点
          const dotCount = (numericValue.match(/\./g) || []).length;
          let sanitizedValue =
            dotCount > 1
              ? numericValue.substring(0, numericValue.lastIndexOf('.'))
              : numericValue;

          // 限制小数点后只能有一位数字
          const dotIndex = sanitizedValue.indexOf('.');
          if (dotIndex !== -1 && dotIndex < sanitizedValue.length - 2) {
            sanitizedValue = sanitizedValue.substring(0, dotIndex + 2);
          }

          setEditingRemaining(sanitizedValue);

          if (bean.capacity && sanitizedValue.trim() !== '') {
            const capacityNum = parseFloat(bean.capacity);
            const remainingNum = parseFloat(sanitizedValue);

            if (!isNaN(capacityNum) && !isNaN(remainingNum)) {
              if (remainingNum > capacityNum) {
                setEditingRemaining(bean.capacity);
                setBean(prev => ({
                  ...prev,
                  remaining: prev.capacity,
                }));
                return;
              }
            }
          }

          setBean(prev => ({
            ...prev,
            remaining: sanitizedValue,
          }));
        } else if (field === 'roastLevel') {
          setBean(prev => ({
            ...prev,
            [field]: safeValue,
          }));

          if (safeValue) {
            autoSetFlavorPeriod(safeValue);
          }
        } else if (field === 'name') {
          // 更新名称
          setBean(prev => ({
            ...prev,
            [field]: safeValue,
          }));

          setBlendComponents(prev => {
            const autofillResult = autofillBlendComponentsFromName(
              prev,
              safeValue,
              blendComponentSuggestions,
              blendComponentNameAutofillRef.current,
              enabledBlendComponentFields
            );

            blendComponentNameAutofillRef.current =
              autofillResult.autofillComponents;

            return autofillResult.components;
          });
        } else {
          setBean(prev => ({
            ...prev,
            [field]: safeValue,
          }));
        }
      };

    // 添加拼配成分处理函数
    const handleAddBlendComponent = () => {
      setBlendComponents(prev => {
        const totalPercentage = prev.reduce(
          (sum, comp) => (comp.percentage ? sum + comp.percentage : sum),
          0
        );

        if (prev.length > 1 && totalPercentage >= 100) {
          return prev;
        }

        return [
          ...prev,
          {
            origin: '',
            country: '',
            region: '',
            estate: '',
            processingStation: '',
            altitude: '',
            process: '',
            batch: '',
            variety: '',
          },
        ];
      });
    };

    const handleRemoveBlendComponent = (index: number) => {
      setBlendComponents(prev =>
        prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)
      );
    };

    const handleBlendComponentChange = (
      index: number,
      field: keyof BlendComponent,
      value: string | number
    ) => {
      setBlendComponents(prev => {
        const newComponents = [...prev];

        if (field === 'percentage') {
          newComponents[index] = { ...newComponents[index] };
          if (value === '' || value == null) {
            delete newComponents[index].percentage;
          } else {
            newComponents[index].percentage =
              typeof value === 'string' ? parseInt(value, 10) || 0 : value;
          }
        } else {
          return updateBlendComponentsDelimitedField(
            newComponents,
            index,
            field,
            value as string
          );
        }

        return newComponents;
      });
    };

    // 提交表单
    const handleSubmit = async () => {
      validateRemaining();

      if (!isBeanReadyToSave(bean)) {
        return;
      }

      const presetWrites: Promise<void>[] = [];
      const addPresetValues = (
        key: BlendPresetKey,
        defaultValues: string[],
        value?: string | string[]
      ) => {
        normalizeDelimitedTextList(value).forEach(item => {
          if (!defaultValues.includes(item)) {
            presetWrites.push(addCustomPreset(key, item));
          }
        });
      };

      // 保存自定义的预设值
      blendComponents.forEach(component => {
        addPresetValues('origins', DEFAULT_ORIGINS, component.origin);
        addPresetValues('countries', [], component.country);
        addPresetValues('regions', [], component.region);
        addPresetValues('estates', DEFAULT_ESTATES, component.estate);
        addPresetValues('processingStations', [], component.processingStation);
        addPresetValues('altitudes', [], component.altitude);
        addPresetValues('processes', DEFAULT_PROCESSES, component.process);
        addPresetValues('batches', [], component.batch);
        addPresetValues('varieties', DEFAULT_VARIETIES, component.variety);
      });

      if (bean.roaster?.trim()) {
        presetWrites.push(addCustomPreset('roasters', bean.roaster));
      }

      if (bean.roastLevel?.trim()) {
        presetWrites.push(addCustomPreset('roastLevels', bean.roastLevel));
      }

      bean.flavor?.forEach(flavor => {
        presetWrites.push(addCustomPreset('flavors', flavor));
      });
      try {
        await Promise.all(presetWrites);
      } catch (error) {
        console.error('保存预设失败:', error);
        const { showToast } =
          await import('@/components/common/feedback/LightToast');
        showToast({ type: 'error', title: '保存预设失败，请重试' });
        return;
      }

      // 准备保存的数据
      const finalBean = prepareCoffeeBeanRoasterFieldsForSave(
        { ...bean, blendComponents },
        { roasterFieldEnabled }
      );

      // 调用保存回调
      if (await onSave(finalBean)) {
        draftFinishedRef.current = true;
        if (canSaveDraft) clearCoffeeBeanFormDraftSession();
        modalHistory.closeAllByPrefix('bean-form');
      }
    };

    // 切换冷冻状态
    const toggleFrozenState = () => {
      setBean(prev => ({
        ...prev,
        isFrozen: !prev.isFrozen,
      }));
    };

    // 切换在途状态
    const toggleInTransitState = () => {
      setBean(prev => {
        const nextIsInTransit = !prev.isInTransit;

        if (!nextIsInTransit) {
          return {
            ...prev,
            isInTransit: false,
          };
        }

        const shouldFillFlavorPeriod =
          !!prev.roastLevel?.trim() && !prev.startDay && !prev.endDay;
        const flavorPeriod = shouldFillFlavorPeriod
          ? getFlavorPeriodForBeanDraft(prev)
          : null;

        return {
          ...prev,
          isInTransit: true,
          roastDate: '',
          startDay: flavorPeriod
            ? flavorPeriod.startDay || undefined
            : prev.startDay,
          endDay: flavorPeriod ? flavorPeriod.endDay || undefined : prev.endDay,
          isFrozen: false,
        };
      });
    };

    // 处理图片上传
    const handleImageUpload = async (file: File) => {
      try {
        const image = await processImageFile(file, {
          compression: BEAN_IMAGE_COMPRESSION_OPTIONS,
        });
        setBean(prev => ({ ...prev, image }));
      } catch (error) {
        alert(
          error instanceof ImageProcessingError
            ? error.message
            : '图片处理失败，请更换图片后重试'
        );
      }
    };

    // 处理背面图片上传
    const handleBackImageUpload = async (file: File) => {
      try {
        const backImage = await processImageFile(file, {
          compression: BEAN_IMAGE_COMPRESSION_OPTIONS,
        });
        setBean(prev => ({ ...prev, backImage }));
      } catch (error) {
        alert(
          error instanceof ImageProcessingError
            ? error.message
            : '背面图片处理失败，请更换图片后重试'
        );
      }
    };

    // 渲染进度条
    const renderProgressBar = () => {
      const currentIndex = getCurrentStepIndex();
      const progress = ((currentIndex + 1) / steps.length) * 100;

      return (
        <div className="h-1 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700">
          <div
            className="h-full bg-neutral-800 transition-all duration-300 ease-in-out dark:bg-neutral-200"
            style={{ width: `${progress}%` }}
          />
        </div>
      );
    };

    // 渲染步骤内容
    const renderStepContent = () => {
      switch (currentStep) {
        case 'basic':
          return (
            <BasicInfo
              bean={{
                ...bean,
                image: bean.image ?? storedImage,
                backImage: bean.backImage ?? storedBackImage,
              }}
              onBeanChange={handleInputChange}
              onImageUpload={handleImageUpload}
              onBackImageUpload={handleBackImageUpload}
              editingRemaining={editingRemaining}
              validateRemaining={validateRemaining}
              handleCapacityBlur={handleCapacityBlur}
              toggleInTransitState={toggleInTransitState}
              recognitionImage={recognitionImage}
              onCapacityChange={handleCapacityChangeForTypeInference}
              roasterLogo={roasterLogo}
              roasterFieldEnabled={roasterFieldEnabled}
              roasterSuggestions={roasterSuggestions}
              roastingSourceBeanId={roastingSourceBeanId}
            />
          );

        case 'detail':
          return (
            <DetailInfo
              bean={bean}
              onBeanChange={handleInputChange}
              blendComponents={blendComponents}
              fieldIds={visibleBlendComponentFields}
              onBlendComponentsChange={{
                add: handleAddBlendComponent,
                remove: handleRemoveBlendComponent,
                change: handleBlendComponentChange,
              }}
              autoSetFlavorPeriod={autoSetFlavorPeriod}
              toggleFrozenState={toggleFrozenState}
            />
          );

        case 'flavor':
          return (
            <FlavorInfo
              bean={bean}
              flavorInput={flavorInput}
              onFlavorInputChange={setFlavorInput}
              onAddFlavor={handleAddFlavor}
              onRemoveFlavor={handleRemoveFlavor}
            />
          );

        default:
          return null;
      }
    };

    const renderNextButton = () => {
      const isLastStep = getCurrentStepIndex() === steps.length - 1;
      const canComplete = isBeanReadyToSave(bean);
      const showSaveButton = !isLastStep;
      const nextButtonDisabled = isLastStep && !canComplete;

      const springTransition = { stiffness: 500, damping: 25 };
      const buttonBaseClass =
        'rounded-full bg-neutral-100 text-neutral-800 transition-opacity disabled:cursor-not-allowed disabled:opacity-50 dark:bg-neutral-800 dark:text-neutral-100';

      return (
        <div className="pb-safe-bottom flex items-center justify-center pt-4">
          <div className="flex items-center justify-center gap-2">
            <AnimatePresence mode="popLayout">
              {showSaveButton && (
                <motion.button
                  key="save-button"
                  type="button"
                  onClick={handleSubmit}
                  disabled={!canComplete}
                  className={`${buttonBaseClass} flex shrink-0 items-center gap-2 px-4 py-3`}
                  title="快速保存"
                  initial={{ scale: 0.8, opacity: 0, x: 15 }}
                  animate={{ scale: 1, opacity: canComplete ? 1 : 0.5, x: 0 }}
                  exit={{ scale: 0.8, opacity: 0, x: 15 }}
                  whileHover={canComplete ? { scale: 1.05 } : undefined}
                  whileTap={canComplete ? { scale: 0.96 } : undefined}
                  transition={springTransition}
                >
                  <Check className="h-4 w-4" strokeWidth="3" />
                  <span className="font-medium">完成</span>
                </motion.button>
              )}
            </AnimatePresence>

            <motion.button
              layout
              type="button"
              onClick={handleNextStep}
              disabled={nextButtonDisabled}
              transition={springTransition}
              whileHover={!nextButtonDisabled ? { scale: 1.05 } : undefined}
              whileTap={!nextButtonDisabled ? { scale: 0.96 } : undefined}
              className={`${buttonBaseClass} flex items-center justify-center ${isLastStep ? 'px-6 py-3' : 'p-4'}`}
            >
              {isLastStep ? (
                <span className="font-medium">完成</span>
              ) : (
                <ArrowRight className="h-4 w-4" strokeWidth="3" />
              )}
            </motion.button>
          </div>
        </div>
      );
    };

    // 钩子函数确保任何步骤切换时都验证剩余容量
    useEffect(() => {
      validateRemaining();
    }, [currentStep, validateRemaining]);

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 py-6">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handleBack}
              className="-m-3 cursor-pointer rounded-full p-3"
            >
              <ArrowLeft className="h-5 w-5 text-neutral-800 dark:text-neutral-200" />
            </button>

            <div className="flex-1 px-4">{renderProgressBar()}</div>

            <div className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
              {getCurrentStepIndex() + 1}/{steps.length}
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          <AnimatePresence mode="wait">{renderStepContent()}</AnimatePresence>
        </div>

        <div className="shrink-0">{renderNextButton()}</div>
        <ActionDrawer
          isOpen={isDraftExitOpen}
          onClose={cancelDraftExit}
          historyId="bean-form-draft-exit"
        >
          <ActionDrawer.Content>
            <p className="text-neutral-500 dark:text-neutral-400">
              当前内容尚未完成，你可以先保存为草稿，稍后继续；也可以直接离开。
            </p>
          </ActionDrawer.Content>
          <ActionDrawer.Actions>
            <ActionDrawer.SecondaryButton onClick={discardDraft}>
              离开
            </ActionDrawer.SecondaryButton>
            <ActionDrawer.PrimaryButton onClick={saveDraftAndClose}>
              保存草稿
            </ActionDrawer.PrimaryButton>
          </ActionDrawer.Actions>
        </ActionDrawer>
      </div>
    );
  }
);

CoffeeBeanForm.displayName = 'CoffeeBeanForm';

export default CoffeeBeanForm;
