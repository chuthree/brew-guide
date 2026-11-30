'use client';

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import { ArrowRight } from 'lucide-react';
import { CustomEquipment } from '@/lib/core/config';
import { isEspressoMachine } from '@/lib/utils/equipmentUtils';
import {
  applyStagePourTypeDefaults,
  createInitialStagesForEquipment,
  createNewStageForEquipment,
  normalizeStageDefaults,
} from '@/lib/brewing/stageDefaults';
import { Steps, NameStep, ParamsStep, StagesStep, Stage } from './components';
import type { Step } from './components';
import { MethodWithStages } from '@/lib/types/method';
import { showToast } from '@/components/common/feedback/LightToast';
import { showErrorReport } from '@/lib/feedback/errorReport';

// 数据规范化辅助函数
const normalizeMethodData = (
  method: Partial<MethodWithStages>,
  customEquipment: CustomEquipment
): MethodWithStages => {
  const normalizedMethod = { ...method };

  // 确保params存在
  if (!normalizedMethod.params) {
    normalizedMethod.params = {
      coffee: '',
      water: '',
      ratio: '',
      grindSize: '',
      temp: '',
      stages: [],
    };
  } else {
    // 规范化params对象
    normalizedMethod.params = { ...normalizedMethod.params };

    // 确保水量、咖啡粉量是字符串格式
    if (normalizedMethod.params) {
      ['water', 'coffee'].forEach(field => {
        const fieldKey = field as keyof typeof normalizedMethod.params;
        if (normalizedMethod.params![fieldKey] !== undefined) {
          const fieldValue = normalizedMethod.params![fieldKey];
          if (typeof fieldValue === 'number') {
            (normalizedMethod.params as Record<string, unknown>)[fieldKey] =
              `${fieldValue}g`;
          } else if (
            typeof fieldValue === 'string' &&
            !fieldValue.endsWith('g')
          ) {
            (normalizedMethod.params as Record<string, unknown>)[fieldKey] =
              `${fieldValue}g`;
          }
        }
      });
    }

    // 确保温度是字符串格式
    if (normalizedMethod.params.temp !== undefined) {
      if (typeof normalizedMethod.params.temp === 'number') {
        normalizedMethod.params.temp = `${normalizedMethod.params.temp}°C`;
      } else if (
        typeof normalizedMethod.params.temp === 'string' &&
        !normalizedMethod.params.temp.endsWith('°C')
      ) {
        normalizedMethod.params.temp = `${normalizedMethod.params.temp}°C`;
      }
    }

    // 规范化每个阶段的水量
    if (Array.isArray(normalizedMethod.params.stages)) {
      normalizedMethod.params.stages = normalizedMethod.params.stages.map(
        stage => {
          const normalizedStage = { ...stage } as Record<string, unknown>;
          if (normalizedStage.water !== undefined) {
            if (typeof normalizedStage.water === 'number') {
              normalizedStage.water = `${normalizedStage.water}g`;
            } else if (
              typeof normalizedStage.water === 'string' &&
              !normalizedStage.water.endsWith('g')
            ) {
              normalizedStage.water = `${normalizedStage.water}g`;
            }
          }
          return normalizeStageDefaults(
            normalizedStage as unknown as Stage,
            customEquipment
          );
        }
      );
    }
  }

  if (isEspressoMachine(customEquipment) && normalizedMethod.params) {
    const extractionStage = normalizedMethod.params.stages?.find(
      stage => stage.pourType === 'extraction'
    );
    normalizedMethod.params.extractionTime =
      normalizedMethod.params.extractionTime ??
      extractionStage?.duration ??
      extractionStage?.time ??
      25;
    normalizedMethod.params.liquidWeight =
      normalizedMethod.params.liquidWeight ??
      (extractionStage?.water
        ? `${String(extractionStage.water).replace('g', '')}g`
        : normalizedMethod.params.water);
  }

  return normalizedMethod as MethodWithStages;
};

const isValidDuration = (duration: number | undefined): boolean => {
  if (duration === undefined) return true;
  return Number.isInteger(duration) && duration >= 0;
};

const hasStageDuration = (duration: number | undefined): boolean => {
  return typeof duration === 'number';
};

const isValidWater = (
  water: string | number | undefined,
  pourType: string | undefined
): boolean => {
  if (pourType === 'wait') return true;
  if (water === undefined || water === null || water === '') return false;
  const waterText = String(water).trim();
  if (!waterText) return false;
  const waterValue = parseInt(waterText.replace('g', '') || '0');
  return Number.isInteger(waterValue) && waterValue >= 0;
};

// 使用从 types.ts 导入的类型定义
// MethodWithStages 替代 _Method
// Stage 替代 _Stage

// 定义步骤类型
// type Step = 'name' | 'params' | 'stages'; // 已在Steps.tsx中定义并导出

// 修改组件 props 类型
interface CustomMethodFormProps {
  initialMethod?: MethodWithStages;
  customEquipment: CustomEquipment;
  onSave: (method: MethodWithStages) => void | Promise<unknown>;
  onBack: () => void;
  /** 当前步骤，由父组件控制（用于历史栈管理） */
  currentStep?: number;
  /** 步骤变化回调，通知父组件步骤变化 */
  onStepChange?: (step: number) => void;
  /** 是否启用冲泡步骤编辑。笔记模式下新增方案只保留基本参数。 */
  enableStageEditing?: boolean;
  chromeMode?: 'internal' | 'drawer';
  onChromeChange?: (chrome: {
    doneLabel: string;
    doneDisabled: boolean;
    canGoBack: boolean;
  }) => void;
}

export interface CustomMethodFormHandle {
  back: () => void;
  done: () => void;
  skipStages: () => void;
}

/**
 * 自定义冲泡方案表单组件
 */
const CustomMethodForm = React.forwardRef<
  CustomMethodFormHandle,
  CustomMethodFormProps
>(
  (
    {
      initialMethod,
      customEquipment,
      onSave,
      onBack,
      currentStep: externalStep,
      onStepChange,
      enableStageEditing = true,
      chromeMode = 'internal',
      onChromeChange,
    },
    ref
  ) => {
    // ===== 状态管理 =====
    // 内部步骤状态（当没有外部控制时使用）
    const [internalStep, setInternalStep] = useState<Step>('name');

    // 步骤映射：数字步骤 <-> 字符串步骤
    const stepOrder = useMemo<Step[]>(
      () =>
        enableStageEditing ? ['name', 'params', 'stages'] : ['name', 'params'],
      [enableStageEditing]
    );

    // 根据外部步骤号获取实际步骤
    const currentStep: Step = externalStep
      ? stepOrder[Math.min(Math.max(externalStep, 1), stepOrder.length) - 1]
      : internalStep;

    // 设置步骤的函数（同时通知父组件）
    const setCurrentStep = useCallback(
      (step: Step) => {
        if (onStepChange) {
          const stepIndex = stepOrder.indexOf(step);
          onStepChange(stepIndex + 1);
        } else {
          setInternalStep(step);
        }
      },
      [onStepChange, stepOrder]
    );

    // 阶段用时编辑状态（新数据模型）
    const [editingDuration, setEditingDuration] = useState<{
      index: number;
      value: string;
    } | null>(null);
    // 阶段注水量编辑状态（新数据模型）
    const [editingWater, setEditingWater] = useState<{
      index: number;
      value: string;
    } | null>(null);
    const [showWaterTooltip, setShowWaterTooltip] = useState<number | null>(
      null
    );

    // ===== DOM引用 =====
    const inputRef = useRef<HTMLInputElement>(null);
    const stagesContainerRef = useRef<HTMLDivElement>(null);
    const newStageRef = useRef<HTMLDivElement>(null);

    // ===== 工具函数 =====

    const [method, setMethod] = useState<MethodWithStages>(() => {
      if (initialMethod) {
        const normalized = normalizeMethodData(initialMethod, customEquipment);
        if (customEquipment.hasValve && normalized.params.stages) {
          normalized.params.stages = normalized.params.stages.map(stage => ({
            ...stage,
            label: stage.label.replace(/\s*\[开阀\]|\s*\[关阀\]/g, '').trim(),
          }));
        }
        return normalized;
      }

      const isEspresso = isEspressoMachine(customEquipment);

      // 意式机类型（使用新数据模型）
      if (isEspresso) {
        return {
          name: '',
          params: {
            coffee: '18g',
            water: '36g',
            ratio: '1:2',
            grindSize: '细',
            temp: '93°C',
            extractionTime: 25,
            liquidWeight: '36g',
            stages: enableStageEditing
              ? [
                  {
                    duration: 25,
                    label: '萃取浓缩',
                    water: '36',
                    detail: '标准意式浓缩',
                    pourType: 'extraction',
                  },
                ]
              : [],
          },
        };
      }

      return {
        name: '',
        params: {
          coffee: '15g',
          water: '225g',
          ratio: '1:15',
          grindSize: '中细',
          temp: '92°C',
          stages: enableStageEditing
            ? createInitialStagesForEquipment(customEquipment, '15g')
            : [],
        },
      };
    });

    // ===== 步骤配置 =====
    const steps = React.useMemo(
      () =>
        stepOrder.map(id => ({
          id,
          label:
            id === 'name'
              ? '方案名称'
              : id === 'params'
                ? '基本参数'
                : '冲泡步骤',
        })),
      [stepOrder]
    );

    // ===== 基本功能函数 =====
    const getCurrentStepIndex = useCallback(
      () => steps.findIndex(step => step.id === currentStep),
      [steps, currentStep]
    );

    const handleNextStep = useCallback(() => {
      const currentIndex = getCurrentStepIndex();
      if (currentIndex < steps.length - 1) {
        setCurrentStep(steps[currentIndex + 1].id);
      }
    }, [getCurrentStepIndex, setCurrentStep, steps]);

    // UI 返回按钮处理 - 始终调用 onBack（即 modalHistory.back()）
    // 这样可以保证浏览器历史栈和内部状态同步
    // modalHistory 会通过 popstate 事件触发 onStepChange 来更新步骤状态
    const handleBack = useCallback(() => {
      if (chromeMode === 'drawer') {
        const currentIndex = getCurrentStepIndex();
        if (currentIndex > 0) {
          setCurrentStep(steps[currentIndex - 1].id);
          return;
        }
      }

      onBack();
    }, [chromeMode, getCurrentStepIndex, onBack, setCurrentStep, steps]);

    const formatTime = (seconds: number) => {
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    const _formatWater = (water: string | number | undefined) => {
      if (water === undefined || water === null || water === '') return '0g';
      if (typeof water === 'number') return `${water}g`;
      return water.endsWith('g') ? water : `${water}g`;
    };

    // ===== 副作用 =====

    // 自动聚焦输入框
    useEffect(() => {
      if (currentStep === 'name' && inputRef.current) {
        inputRef.current.focus();
      }
    }, [currentStep]);

    // ===== 事件处理函数 =====

    const syncEspressoParamsFromStages = useCallback(
      (
        params: MethodWithStages['params'],
        stages: Stage[]
      ): MethodWithStages['params'] => {
        if (!isEspressoMachine(customEquipment)) {
          return { ...params, stages };
        }

        const extractionStage = stages.find(
          stage => stage.pourType === 'extraction'
        );
        const liquidValue = extractionStage?.water
          ? parseInt(String(extractionStage.water).replace('g', '') || '0')
          : 0;

        if (!extractionStage || liquidValue <= 0) {
          return { ...params, stages };
        }

        const coffee = parseFloat(params.coffee.replace('g', ''));
        const ratio = liquidValue / coffee;

        return {
          ...params,
          stages,
          water: String(extractionStage.water),
          liquidWeight: `${String(extractionStage.water).replace('g', '')}g`,
          extractionTime: extractionStage.duration ?? extractionStage.time,
          ratio:
            coffee > 0
              ? `1:${Number.isInteger(ratio) ? ratio.toString() : ratio.toFixed(1)}`
              : params.ratio,
        };
      },
      [customEquipment]
    );

    const handleStagesChange = (stages: Stage[]) => {
      setMethod(prev => ({
        ...prev,
        params: syncEspressoParamsFromStages(prev.params, stages),
      }));
    };

    // 处理步骤变更
    const handleStageChange = (
      index: number,
      field: keyof Stage,
      value: string | number
    ) => {
      const newStages = [...method.params.stages];
      const stage = { ...newStages[index] };

      // 根据字段类型处理值
      if (field === 'duration') {
        // 新数据模型：阶段用时
        const durationValue =
          typeof value === 'number' ? value : parseInt(value.toString()) || 0;
        stage.duration = Math.max(0, durationValue); // 确保非负
      } else if (field === 'time' || field === 'pourTime') {
        // 旧数据模型兼容：数值类型
        stage[field] = value as number;

        // 当更新累计时间时，自动更新注水时间为阶段时间长度（当前阶段时间与上一阶段时间的差值）
        if (field === 'time' && !isEspressoMachine(customEquipment)) {
          // 获取当前阶段的索引和时间值
          const currentTime = parseInt(value.toString()) || 0;

          // 获取上一个阶段的时间（如果存在）
          let previousTime = 0;
          if (index > 0) {
            const previousStage = method.params.stages[index - 1];
            previousTime = previousStage.time || 0;
          }

          // 计算阶段时间长度（当前阶段时间与上一阶段时间的差值）
          const stageDuration = currentTime - previousTime;

          // 将注水时间设置为阶段时间长度
          stage.pourTime = stageDuration > 0 ? stageDuration : 0;
        }

        // 确保注水时间不超过总时间
        if (
          field === 'pourTime' &&
          stage.time !== undefined &&
          (stage.pourTime ?? 0) > stage.time
        ) {
          stage.pourTime = stage.time;
        }
      } else if (field === 'label' || field === 'detail' || field === 'water') {
        // 字符串类型
        if (field === 'water' && typeof value === 'string' && value) {
          // 新数据模型：阶段注水量（不带 g 后缀存储）
          const waterValue = value.replace('g', '');
          stage[field] = waterValue;
        } else {
          stage[field] = value as string;
        }
      } else if (field === 'pourType') {
        // 注水类型
        stage[field] = value as string;
      }

      // 更新method状态
      newStages[index] = stage;

      // 水量特殊处理 - 更新总水量
      const updatedParams = { ...method.params, stages: newStages };

      // 手冲模式：阶段水量变更时，不应该自动更新总水量
      // 总水量应该只在用户修改咖啡粉量、水粉比时才自动计算
      // 阶段水量是累计水量，应该受总水量限制，但不应该反过来影响总水量
      if (field === 'water' && !isEspressoMachine(customEquipment)) {
        // 手冲模式：不自动更新总水量，保持用户设定的总水量不变
        // 这样确保用户的总水量设定不会因为阶段水量的修改而意外改变
      } else if (field === 'water' && isEspressoMachine(customEquipment)) {
        // 意式机模式：萃取步骤的液重变化时，同步更新总水量和水粉比
        if (stage.pourType === 'extraction') {
          // 只有当水量有效时才更新总水量和比例
          const liquidValue = stage.water
            ? parseInt((stage.water as string).replace('g', '') || '0')
            : 0;

          if (liquidValue > 0) {
            updatedParams.water = stage.water as string;

            // 根据咖啡粉量和液重计算新的水粉比
            const coffee = parseFloat(method.params.coffee.replace('g', ''));
            const liquid = liquidValue;

            // 计算比值
            const ratio = liquid / coffee;
            // 如果比值是整数，则不显示小数点
            const newRatio =
              coffee > 0
                ? `1:${Number.isInteger(ratio) ? ratio.toString() : ratio.toFixed(1)}`
                : method.params.ratio;

            updatedParams.ratio = newRatio;
          }
          // 如果水量为空或0，保持原有的总水量和比例不变
        }
        // 对于饮料类型的水量变化，不影响总水量和比例
      }

      setMethod({
        ...method,
        params: updatedParams,
      });
    };

    const addStage = () => {
      const newStage = createNewStageForEquipment(customEquipment, {
        existingStages: method.params.stages,
        coffee: method.params.coffee,
      });

      // 更新方法
      setMethod({
        ...method,
        params: {
          ...method.params,
          stages: [...method.params.stages, newStage],
        },
      });

      // 使用setTimeout确保DOM已更新后再滚动
      setTimeout(() => {
        // 首先尝试使用直接引用的方式滚动到新步骤
        if (newStageRef.current) {
          newStageRef.current.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });

          // 额外向上滚动一些距离，确保底部阴影不会遮挡新添加的步骤
          setTimeout(() => {
            const container = stagesContainerRef.current?.parentElement;
            if (container) {
              container.scrollTop += 20; // 向下额外滚动20px，确保新步骤完全可见
            }
          }, 300);
        }
        // 如果没有直接引用，则尝试使用容器的最后一个子元素
        else if (stagesContainerRef.current) {
          const newStageElement = stagesContainerRef.current
            .lastElementChild as HTMLElement;
          if (newStageElement) {
            newStageElement.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
            });

            // 额外向上滚动一些距离，确保底部阴影不会遮挡新添加的步骤
            setTimeout(() => {
              const container = stagesContainerRef.current?.parentElement;
              if (container) {
                container.scrollTop += 20; // 向下额外滚动20px，确保新步骤完全可见
              }
            }, 300);
          }
        }
      }, 100);
    };

    const removeStage = (index: number) => {
      const newStages = [...method.params.stages];
      newStages.splice(index, 1);
      setMethod({
        ...method,
        params: {
          ...method.params,
          stages: newStages,
        },
      });
    };

    // 批量删除多个阶段（时间模式需要同时删除注水阶段和等待阶段）
    const removeStages = (indices: number[]) => {
      // 按索引从大到小排序，这样删除时不会影响前面的索引
      const sortedIndices = [...indices].sort((a, b) => b - a);
      const newStages = [...method.params.stages];
      sortedIndices.forEach(idx => {
        newStages.splice(idx, 1);
      });
      setMethod({
        ...method,
        params: {
          ...method.params,
          stages: newStages,
        },
      });
    };

    // 在指定位置插入阶段（时间模式需要插入等待阶段）
    const insertStage = (index: number, stage: Stage) => {
      const newStages = [...method.params.stages];
      newStages.splice(index, 0, stage);
      setMethod({
        ...method,
        params: {
          ...method.params,
          stages: newStages,
        },
      });
    };

    const handleSubmit = useCallback(
      async (skipStages = false) => {
        // 创建一个方法的深拷贝，以便修改
        const finalMethod = JSON.parse(
          JSON.stringify(method)
        ) as MethodWithStages;

        if (isEspressoMachine(customEquipment)) {
          finalMethod.params = syncEspressoParamsFromStages(
            finalMethod.params,
            finalMethod.params.stages
          );
        }

        if (skipStages || (!enableStageEditing && !initialMethod)) {
          finalMethod.params.stages = [];
        }

        // 如果是聪明杯，将阀门状态添加到步骤名称中
        if (customEquipment.hasValve && finalMethod.params.stages) {
          finalMethod.params.stages = finalMethod.params.stages.map(stage => {
            if (stage.valveStatus) {
              const valveStatusText =
                stage.valveStatus === 'open' ? '[开阀]' : '[关阀]';
              // 确保没有重复添加
              const baseLabel = stage.label
                .replace(/\s*\[开阀\]|\s*\[关阀\]/g, '')
                .trim();
              return {
                ...stage,
                label: `${valveStatusText}${baseLabel}`.trim(),
              };
            }
            return stage;
          });
        }

        // 保存意式机饮料名称到localStorage
        if (isEspressoMachine(customEquipment)) {
          try {
            // 获取所有饮料类型步骤的饮料名称
            const beverageNames = finalMethod.params.stages
              .filter(stage => stage.pourType === 'beverage')
              .map(stage => stage.label)
              .filter(label => label.trim() !== ''); // 排除空名称

            if (beverageNames.length > 0) {
              // 从localStorage读取已保存的饮料名称
              const savedSuggestions = localStorage.getItem(
                'userBeverageSuggestions'
              );
              let userBeverages: string[] = [];

              if (savedSuggestions) {
                userBeverages = JSON.parse(savedSuggestions);
              }

              // 添加新的饮料名称，去重
              const uniqueBeverages = Array.from(
                new Set([...userBeverages, ...beverageNames])
              );

              // 保存回localStorage
              localStorage.setItem(
                'userBeverageSuggestions',
                JSON.stringify(uniqueBeverages)
              );
            }
          } catch (error) {
            // Log error in development only
            if (process.env.NODE_ENV === 'development') {
              console.error('保存饮料名称失败:', error);
            }
            // 继续执行，不影响主要功能
          }
        }

        try {
          // 同步磨豆机刻度到设置
          if (finalMethod.params.grindSize) {
            const { syncGrinderToSettings } = await import('@/lib/grinder');
            await syncGrinderToSettings(
              finalMethod.params.grindSize,
              customEquipment.id,
              finalMethod.name
            );
          }

          // 保存方法
          await onSave(finalMethod);
        } catch (error) {
          showErrorReport({
            title: '保存方案失败',
            source: 'methods:save',
            error,
          });
        }
      },
      [
        customEquipment,
        enableStageEditing,
        initialMethod,
        method,
        onSave,
        syncEspressoParamsFromStages,
      ]
    );

    const handleCoffeeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const coffee = e.target.value;
      // 根据咖啡粉量和水粉比计算总水量
      const ratio = method.params.ratio.replace('1:', '');
      let totalWater = '';

      if (coffee && ratio) {
        totalWater = `${Math.round(parseFloat(coffee) * parseFloat(ratio))}g`;
      }

      // 获取旧总水量
      const oldTotalWater = parseInt(
        method.params.water.replace('g', '') || '0'
      );
      // 获取新总水量
      const newTotalWater = totalWater
        ? parseInt(totalWater.replace('g', ''))
        : 0;

      // 计算水量调整比例
      const waterRatio =
        oldTotalWater > 0 && newTotalWater > 0
          ? newTotalWater / oldTotalWater
          : 1;

      // 更新所有步骤的水量（排除 Bypass 步骤）
      const newStages = [...method.params.stages].map((stage, index) => {
        const updatedStage = { ...stage };

        // Bypass 步骤不参与自动水量调整
        if (stage.pourType === 'bypass') {
          return updatedStage;
        }

        if (isEspressoMachine(customEquipment)) {
          // 意式机：只更新萃取步骤的液重与总水量相同
          if (stage.pourType === 'extraction' && coffee && ratio) {
            updatedStage.water = totalWater;
          }
        } else {
          // 手冲模式处理

          // 如果是第一个步骤，并且没有水量或水量为0，则设置默认值（咖啡粉量的2倍）
          if (
            index === 0 &&
            (!updatedStage.water ||
              parseInt((updatedStage.water as string).replace('g', '')) === 0)
          ) {
            if (coffee) {
              const waterAmount = Math.round(parseFloat(coffee) * 2);
              updatedStage.water = `${waterAmount}g`;
            }
          }
          // 否则按比例更新所有步骤的水量
          else if (updatedStage.water) {
            const stageWater =
              typeof updatedStage.water === 'number'
                ? updatedStage.water
                : parseInt(updatedStage.water.replace('g', '') || '0');

            // 按比例调整水量
            const adjustedWater = Math.round(stageWater * waterRatio);
            updatedStage.water = `${adjustedWater}g`;
          }
        }

        return updatedStage;
      });

      setMethod({
        ...method,
        params: {
          ...method.params,
          coffee: `${coffee}g`,
          water: totalWater, // 更新总水量
          liquidWeight: isEspressoMachine(customEquipment)
            ? totalWater
            : method.params.liquidWeight,
          stages: newStages, // 更新步骤
        },
      });
    };

    const handleRatioChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const ratio = e.target.value;
      // 根据咖啡粉量和水粉比计算总水量
      const coffee = method.params.coffee.replace('g', '');
      let totalWater = '';

      if (coffee && ratio) {
        totalWater = `${Math.round(parseFloat(coffee) * parseFloat(ratio))}g`;
      }

      // 获取旧总水量
      const oldTotalWater = parseInt(
        method.params.water.replace('g', '') || '0'
      );
      // 获取新总水量
      const newTotalWater = totalWater
        ? parseInt(totalWater.replace('g', ''))
        : 0;

      // 计算水量调整比例
      const waterRatio =
        oldTotalWater > 0 && newTotalWater > 0
          ? newTotalWater / oldTotalWater
          : 1;

      // 更新所有步骤的水量（排除 Bypass 步骤）
      const newStages = [...method.params.stages].map((stage, index) => {
        const updatedStage = { ...stage };

        // Bypass 步骤不参与自动水量调整
        if (stage.pourType === 'bypass') {
          return updatedStage;
        }

        if (isEspressoMachine(customEquipment)) {
          // 意式机：只更新萃取步骤的液重与总水量相同
          if (stage.pourType === 'extraction' && coffee && ratio) {
            updatedStage.water = totalWater;
          }
        } else {
          // 手冲模式处理

          // 如果是第一个步骤，并且没有水量或水量为0，则设置默认值（咖啡粉量的2倍）
          if (
            index === 0 &&
            (!updatedStage.water ||
              parseInt((updatedStage.water as string).replace('g', '')) === 0)
          ) {
            if (coffee) {
              const waterAmount = Math.round(parseFloat(coffee) * 2);
              updatedStage.water = `${waterAmount}g`;
            }
          }
          // 否则按比例更新所有步骤的水量
          else if (updatedStage.water) {
            const stageWater =
              typeof updatedStage.water === 'number'
                ? updatedStage.water
                : parseInt(updatedStage.water.replace('g', '') || '0');

            // 按比例调整水量
            const adjustedWater = Math.round(stageWater * waterRatio);
            updatedStage.water = `${adjustedWater}g`;
          }
        }

        return updatedStage;
      });

      setMethod({
        ...method,
        params: {
          ...method.params,
          ratio: `1:${ratio}`,
          water: totalWater, // 更新总水量
          liquidWeight: isEspressoMachine(customEquipment)
            ? totalWater
            : method.params.liquidWeight,
          stages: newStages, // 更新步骤
        },
      });
    };

    const handleTempChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const temp = e.target.value;
      setMethod({
        ...method,
        params: {
          ...method.params,
          temp: temp ? `${temp}°C` : '',
        },
      });
    };

    // 意式机特有 - 处理萃取时间变更
    const handleExtractionTimeChange = (time: number) => {
      if (!isEspressoMachine(customEquipment)) return;

      // 更新第一个萃取步骤的时间（使用 duration 字段）
      const newStages = method.params.stages.map((stage, index) =>
        stage.pourType === 'extraction' || index === 0
          ? { ...stage, duration: time }
          : stage
      );

      setMethod({
        ...method,
        params: {
          ...method.params,
          extractionTime: time,
          stages: newStages,
        },
      });
    };

    // 意式机特有 - 处理液重变更
    const handleLiquidWeightChange = (liquidWeight: string) => {
      if (!isEspressoMachine(customEquipment)) return;

      // 获取旧液重（第一个萃取步骤的水量）
      const extractionStage = method.params.stages.find(
        stage => stage.pourType === 'extraction'
      );
      const oldLiquidWeight = extractionStage?.water
        ? typeof extractionStage.water === 'number'
          ? extractionStage.water
          : parseInt(extractionStage.water.replace('g', '') || '0')
        : 0;

      // 获取新液重
      const newLiquidWeight = parseInt(liquidWeight.replace('g', '') || '0');

      // 计算液重调整比例
      const _liquidRatio =
        oldLiquidWeight > 0 && newLiquidWeight > 0
          ? newLiquidWeight / oldLiquidWeight
          : 1;

      // 更新所有萃取步骤的水量
      const newStages = [...method.params.stages].map(stage => {
        const updatedStage = { ...stage };

        // 只更新萃取类型步骤的水量
        if (stage.pourType === 'extraction') {
          updatedStage.water = liquidWeight;
        }

        return updatedStage;
      });

      // 根据咖啡粉量和液重计算新的水粉比
      const coffee = parseFloat(method.params.coffee.replace('g', ''));
      const liquid = newLiquidWeight;

      // 计算比值
      const ratio = liquid / coffee;
      // 如果比值是整数，则不显示小数点
      const newRatio =
        coffee > 0
          ? `1:${Number.isInteger(ratio) ? ratio.toString() : ratio.toFixed(1)}`
          : method.params.ratio;

      setMethod({
        ...method,
        params: {
          ...method.params,
          water: liquidWeight, // 更新总水量与萃取液重同步
          liquidWeight,
          ratio: newRatio, // 更新水粉比
          stages: newStages,
        },
      });
    };

    // 处理所有器具类型的注水方式变更
    const handlePourTypeChange = (index: number, value: string) => {
      const newStages = [...method.params.stages];
      const stage = { ...newStages[index] } as Stage;

      // 更新stages
      newStages[index] = applyStagePourTypeDefaults(
        stage,
        value,
        customEquipment
      );

      // 更新方法
      setMethod({
        ...method,
        params: {
          ...method.params,
          stages: newStages,
        },
      });
    };

    // 处理阀门状态变更 - 直接切换开关状态
    const toggleValveStatus = (index: number) => {
      const newStages = [...method.params.stages];
      const stage = { ...newStages[index] };

      // 切换阀门状态
      const newStatus = stage.valveStatus === 'open' ? 'closed' : 'open';
      stage.valveStatus = newStatus;

      // 保留原始的标签内容，移除可能已存在的阀门状态标记
      const baseLabel = stage.label.replace(/\s*\[开阀\]|\s*\[关阀\]/g, '');
      stage.label = baseLabel.trim();

      newStages[index] = stage;
      setMethod({
        ...method,
        params: {
          ...method.params,
          stages: newStages,
        },
      });
    };

    // ===== 渲染函数 =====

    // 渲染步骤内容
    const renderStepContent = () => {
      switch (currentStep) {
        case 'name':
          return (
            <NameStep
              name={method.name}
              onChange={name => setMethod({ ...method, name })}
              isEdit={
                !!initialMethod &&
                !(
                  initialMethod as MethodWithStages & {
                    _isFromCommonMethod?: boolean;
                  }
                )._isFromCommonMethod
              }
            />
          );

        case 'params':
          return (
            <ParamsStep
              params={{
                coffee: method.params.coffee,
                water: method.params.water,
                ratio: method.params.ratio,
                grindSize: method.params.grindSize,
                temp: method.params.temp,
                // 添加意式机特有参数（使用 duration 字段）
                extractionTime: isEspressoMachine(customEquipment)
                  ? (method.params.extractionTime ??
                    method.params.stages[0]?.duration ??
                    method.params.stages[0]?.time)
                  : undefined,
                liquidWeight: isEspressoMachine(customEquipment)
                  ? (method.params.liquidWeight ??
                    method.params.stages[0]?.water)
                  : undefined,
              }}
              onCoffeeChange={handleCoffeeChange}
              onRatioChange={handleRatioChange}
              onGrindSizeChange={grindSize =>
                setMethod({
                  ...method,
                  params: {
                    ...method.params,
                    grindSize,
                  },
                })
              }
              onTempChange={handleTempChange}
              showExtractionTime={isEspressoMachine(customEquipment)}
              // 添加意式机特有参数处理函数
              onExtractionTimeChange={
                isEspressoMachine(customEquipment)
                  ? handleExtractionTimeChange
                  : undefined
              }
              onLiquidWeightChange={
                isEspressoMachine(customEquipment)
                  ? handleLiquidWeightChange
                  : undefined
              }
              customEquipment={customEquipment}
            />
          );

        case 'stages':
          return (
            <StagesStep
              stages={method.params.stages}
              totalWater={method.params.water}
              customEquipment={customEquipment}
              onStageChange={handleStageChange}
              onStagesChange={handleStagesChange}
              onPourTypeChange={handlePourTypeChange}
              toggleValveStatus={toggleValveStatus}
              addStage={addStage}
              removeStage={removeStage}
              removeStages={removeStages}
              insertStage={insertStage}
              formatTime={formatTime}
              showWaterTooltip={showWaterTooltip}
              setShowWaterTooltip={setShowWaterTooltip}
              stagesContainerRef={stagesContainerRef}
              newStageRef={newStageRef}
              coffeeDosage={method.params.coffee}
              editingDuration={editingDuration}
              setEditingDuration={setEditingDuration}
              editingWater={editingWater}
              setEditingWater={setEditingWater}
            />
          );

        default:
          return null;
      }
    };

    const isLastStep = getCurrentStepIndex() === steps.length - 1;
    const isCustomPreset = customEquipment.animationType === 'custom';
    const isEspresso = isEspressoMachine(customEquipment);

    const isStepValid = () => {
      switch (currentStep) {
        case 'name':
          return !!method.name.trim();
        case 'params':
          return (
            !!method.params.coffee.trim() &&
            !!method.params.water.trim() &&
            !!method.params.ratio.trim() &&
            !!method.params.temp.trim() &&
            !!method.params.grindSize.trim()
          );
        case 'stages':
          if (method.params.stages.length === 0) return false;

          return method.params.stages.every(stage => {
            if (isEspresso) {
              switch (stage.pourType) {
                case 'extraction':
                  return (
                    hasStageDuration(stage.duration) &&
                    isValidDuration(stage.duration) &&
                    !!stage.label.trim() &&
                    isValidWater(stage.water, stage.pourType)
                  );
                case 'beverage':
                  return (
                    !!stage.label.trim() &&
                    isValidWater(stage.water, stage.pourType)
                  );
                case 'other':
                  return true;
                default:
                  return !!stage.pourType;
              }
            }

            if (isCustomPreset) {
              if (stage.pourType === 'wait') {
                return (
                  hasStageDuration(stage.duration) &&
                  isValidDuration(stage.duration)
                );
              }

              const basicValidation =
                hasStageDuration(stage.duration) &&
                isValidDuration(stage.duration) &&
                isValidWater(stage.water, stage.pourType);

              if (customEquipment.hasValve) {
                return (
                  basicValidation &&
                  (stage.valveStatus === 'open' ||
                    stage.valveStatus === 'closed')
                );
              }

              return basicValidation;
            }

            if (stage.pourType === 'wait') {
              return (
                hasStageDuration(stage.duration) &&
                isValidDuration(stage.duration)
              );
            }

            if (stage.pourType === 'bypass') {
              return (
                !!stage.label.trim() &&
                isValidWater(stage.water, stage.pourType) &&
                !!stage.pourType
              );
            }

            const basicValidation =
              hasStageDuration(stage.duration) &&
              isValidDuration(stage.duration) &&
              !!stage.label.trim() &&
              isValidWater(stage.water, stage.pourType) &&
              !!stage.pourType;

            if (customEquipment.hasValve) {
              return (
                basicValidation &&
                (stage.valveStatus === 'open' || stage.valveStatus === 'closed')
              );
            }

            return basicValidation;
          });
        default:
          return true;
      }
    };

    const stepValid = isStepValid();

    const getValidationErrorMessage = useCallback((): string | null => {
      switch (currentStep) {
        case 'name':
          if (!method.name.trim()) return '请输入方案名称';
          return null;
        case 'params':
          if (!method.params.coffee.trim()) return '请输入咖啡粉量';
          if (!method.params.water.trim()) return '请输入水量';
          if (!method.params.ratio.trim()) return '请输入水粉比';
          if (!method.params.temp.trim()) return '请输入水温';
          if (!method.params.grindSize.trim()) return '请输入研磨度';
          return null;
        case 'stages':
          if (method.params.stages.length === 0)
            return '请添加至少一个冲泡步骤';

          for (let i = 0; i < method.params.stages.length; i++) {
            const stage = method.params.stages[i];
            const stageNum = i + 1;

            if (isEspresso) {
              switch (stage.pourType) {
                case 'extraction':
                  if (
                    !hasStageDuration(stage.duration) ||
                    !isValidDuration(stage.duration)
                  )
                    return `步骤${stageNum}：请输入萃取时间`;
                  if (!stage.label.trim())
                    return `步骤${stageNum}：请输入步骤名称`;
                  if (!isValidWater(stage.water, stage.pourType))
                    return `步骤${stageNum}：请输入液重`;
                  break;
                case 'beverage':
                  if (!stage.label.trim())
                    return `步骤${stageNum}：请输入饮料名称`;
                  if (!isValidWater(stage.water, stage.pourType))
                    return `步骤${stageNum}：请输入液量`;
                  break;
              }
              continue;
            }

            if (isCustomPreset) {
              if (stage.pourType === 'wait') {
                if (
                  !hasStageDuration(stage.duration) ||
                  !isValidDuration(stage.duration)
                )
                  return `步骤${stageNum}：请输入等待时间`;
                continue;
              }
              if (
                !hasStageDuration(stage.duration) ||
                !isValidDuration(stage.duration)
              )
                return `步骤${stageNum}：请输入阶段用时`;
              if (!isValidWater(stage.water, stage.pourType))
                return `步骤${stageNum}：请输入注水量`;
              if (
                customEquipment.hasValve &&
                stage.valveStatus !== 'open' &&
                stage.valveStatus !== 'closed'
              )
                return `步骤${stageNum}：请设置阀门状态`;
              continue;
            }

            if (stage.pourType === 'wait') {
              if (
                !hasStageDuration(stage.duration) ||
                !isValidDuration(stage.duration)
              )
                return `步骤${stageNum}：请输入等待时间`;
              continue;
            }

            if (stage.pourType === 'bypass') {
              if (!stage.label.trim()) return `步骤${stageNum}：请输入步骤名称`;
              if (!isValidWater(stage.water, stage.pourType))
                return `步骤${stageNum}：请输入水量`;
              continue;
            }

            if (
              !hasStageDuration(stage.duration) ||
              !isValidDuration(stage.duration)
            )
              return `步骤${stageNum}：请输入阶段用时`;
            if (!stage.label.trim()) return `步骤${stageNum}：请输入步骤名称`;
            if (!isValidWater(stage.water, stage.pourType))
              return `步骤${stageNum}：请输入注水量`;
            if (!stage.pourType) return `步骤${stageNum}：请选择注水方式`;
            if (
              customEquipment.hasValve &&
              stage.valveStatus !== 'open' &&
              stage.valveStatus !== 'closed'
            )
              return `步骤${stageNum}：请设置阀门状态`;
          }
          return null;
        default:
          return null;
      }
    }, [
      currentStep,
      customEquipment.hasValve,
      isCustomPreset,
      isEspresso,
      method.name,
      method.params,
    ]);

    const handlePrimaryAction = useCallback(() => {
      if (!stepValid) {
        const errorMessage = getValidationErrorMessage();
        if (errorMessage) {
          showToast({ type: 'error', title: errorMessage });
        }
        return;
      }

      if (isLastStep) {
        void handleSubmit();
        return;
      }

      handleNextStep();
    }, [
      getValidationErrorMessage,
      handleNextStep,
      handleSubmit,
      isLastStep,
      stepValid,
    ]);

    const handleSkipStages = useCallback(() => {
      if (!enableStageEditing || initialMethod || currentStep !== 'stages') {
        return;
      }

      void handleSubmit(true);
    }, [currentStep, enableStageEditing, handleSubmit, initialMethod]);

    React.useImperativeHandle(
      ref,
      () => ({
        back: handleBack,
        done: handlePrimaryAction,
        skipStages: handleSkipStages,
      }),
      [handleBack, handlePrimaryAction, handleSkipStages]
    );

    React.useEffect(() => {
      if (chromeMode !== 'drawer') return;

      onChromeChange?.({
        doneLabel: isLastStep ? '完成' : '下一步',
        doneDisabled: false,
        canGoBack: getCurrentStepIndex() > 0,
      });
    }, [
      chromeMode,
      getCurrentStepIndex,
      isLastStep,
      onChromeChange,
      stepValid,
    ]);

    // 渲染下一步按钮
    const renderNextButton = () => {
      return (
        <div className="modal-bottom-button flex items-center justify-center">
          <button
            type="button"
            onClick={handlePrimaryAction}
            className={`flex cursor-pointer items-center justify-center p-4 ${!stepValid ? 'cursor-not-allowed opacity-50' : ''} ${isLastStep ? 'rounded-full bg-neutral-800 px-6 py-3 text-neutral-100 dark:bg-neutral-200 dark:text-neutral-800' : ''} `}
          >
            {isLastStep ? (
              <span className="font-medium">完成</span>
            ) : (
              <div className="relative flex items-center">
                <div className="h-0.5 w-24 bg-neutral-800 dark:bg-neutral-200"></div>
                <div className="absolute -right-1 translate-x-0 transform">
                  <ArrowRight className="h-5 w-5 text-neutral-800 dark:text-neutral-200" />
                </div>
              </div>
            )}
          </button>
        </div>
      );
    };

    // 最终渲染
    return (
      <>
        {/* 顶部导航栏 */}
        {chromeMode === 'internal' && (
          <Steps steps={steps} currentStep={currentStep} onBack={handleBack} />
        )}

        {/* 步骤内容 */}
        <div className="flex-1 overflow-y-auto pr-2">{renderStepContent()}</div>

        {/* 下一步按钮 */}
        {chromeMode === 'internal' && renderNextButton()}
      </>
    );
  }
);

CustomMethodForm.displayName = 'CustomMethodForm';

export default CustomMethodForm;
