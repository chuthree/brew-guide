import {
  coordinateStoreActions,
  callStoreActionInMutation,
} from '@/lib/data/storeMutationBoundary';
/**
 * 自定义方案 Store
 *
 * 架构设计：
 * - 数据存储在 IndexedDB (customMethods 表)
 * - 按器具ID组织方案
 * - 通过 Zustand 管理内存状态
 * - 替代原来的 customMethods.ts Manager
 */

import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { type Method, type CustomEquipment } from '@/lib/core/config';
import {
  catalogPersistence,
  customMethodRepository,
} from '@/lib/data/repositories';
import { RecordConflictError, stableSnapshot } from '@/lib/data/recordConflict';
import { nextVersion } from '@/lib/equipment/catalog';
import { nanoid } from 'nanoid';
import {
  isLegacyFormat,
  autoMigrateStages,
} from '@/lib/brewing/stageMigration';
import { exportJsonFile } from '@/lib/utils/jsonExport';

/**
 * 自定义方案 Store 状态接口
 */
interface CustomMethodStore {
  // 状态：按器具ID索引的方案
  methodsByEquipment: Record<string, Method[]>;
  isLoading: boolean;
  initialized: boolean;
  error: string | null;

  // 初始化
  loadMethods: () => Promise<void>;

  // 加载特定器具的方案
  loadMethodsForEquipment: (equipmentId: string) => Promise<Method[]>;

  // CRUD 操作
  addMethod: (
    equipmentId: string,
    method: Omit<Method, 'id'>
  ) => Promise<Method>;
  updateMethod: (
    equipmentId: string,
    methodId: string,
    updates: Partial<Method>,
    expectedRecord: Method
  ) => Promise<Method>;
  deleteMethod: (equipmentId: string, methodId: string) => Promise<boolean>;

  // 批量操作
  setMethodsForEquipment: (
    equipmentId: string,
    methods: Method[]
  ) => Promise<void>;
  reorderMethods: (equipmentId: string, methods: Method[]) => Promise<void>;

  // 查询
  getMethodById: (equipmentId: string, methodId: string) => Method | undefined;
  getMethodsForEquipment: (equipmentId: string) => Method[];

  // 刷新
  refreshMethods: () => Promise<void>;
}

/**
 * 生成方案 ID
 */
function generateMethodId(): string {
  return `method-${Date.now()}-${nanoid(7)}`;
}

/**
 * 迁移方案中的旧版 stages 到新格式
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5
 *
 * @param method 方案对象
 * @returns 迁移后的方案对象（如果需要迁移）
 */
function migrateMethodStages(method: Method): Method {
  if (!method.params?.stages || method.params.stages.length === 0) {
    return method;
  }

  // 检测是否为旧格式
  if (isLegacyFormat(method.params.stages)) {
    // 使用自动迁移函数转换 stages
    const migratedStages = autoMigrateStages(method.params.stages);

    if (process.env.NODE_ENV === 'development') {
      console.warn(
        `[CustomMethodStore] 迁移方案 "${method.name}" 的 stages 从旧格式到新格式`
      );
    }

    return {
      ...method,
      params: {
        ...method.params,
        stages: migratedStages,
      },
    };
  }

  return method;
}

/**
 * 确保方案有唯一ID，并迁移旧版 stages
 */
function ensureMethodId(method: Method): Method {
  // 先迁移 stages
  let processedMethod = migrateMethodStages(method);

  // 确保有 ID
  if (!processedMethod.id) {
    processedMethod = { ...processedMethod, id: generateMethodId() };
  }

  return processedMethod;
}

export function prepareImportedMethods(methods: Method[]): Method[] {
  const normalized = methods.map(ensureMethodId);
  if (new Set(normalized.map(method => method.id)).size !== normalized.length)
    throw new RecordConflictError('导入的方案 ID 重复，请检查导入文件。');
  return normalized;
}

async function changeMethods(
  equipmentId: string,
  action: 'create' | 'update' | 'set' | 'reorder',
  change: (current: Method[]) => Method[]
) {
  const { methods, queued } = await catalogPersistence.changeMethods(
    equipmentId,
    change
  );
  publishMethods(equipmentId, methods, action, queued);
  return methods;
}

/**
 * 自定义方案 Store
 */
export const useCustomMethodStore = create<CustomMethodStore>()(
  subscribeWithSelector((set, get) =>
    coordinateStoreActions<CustomMethodStore>(
      {
        methodsByEquipment: {},
        isLoading: false,
        initialized: false,
        error: null,

        loadMethods: async () => {
          if (get().isLoading) return;

          set({ isLoading: true, error: null });

          try {
            const methodsData = await customMethodRepository.list();

            // 转换为记录格式，同时检测并迁移旧格式数据
            const methodsByEquipment: Record<string, Method[]> = {};
            const equipmentsToUpdate: typeof methodsData = [];

            for (const item of methodsData) {
              const originalMethods = item.methods;
              const processedMethods = originalMethods.map(ensureMethodId);

              const hasMigration = originalMethods.some(
                (original, index) => original !== processedMethods[index]
              );

              methodsByEquipment[item.equipmentId] = processedMethods;

              // 如果发生了迁移，记录需要更新的数据
              if (hasMigration) {
                equipmentsToUpdate.push({
                  ...item,
                  methods: processedMethods,
                });
              }
            }

            // 批量更新已迁移的数据到 IndexedDB
            if (equipmentsToUpdate.length > 0) {
              if (process.env.NODE_ENV === 'development') {
                console.warn(
                  `[CustomMethodStore] 正在持久化 ${equipmentsToUpdate.length} 个器具的迁移数据`
                );
              }

              await customMethodRepository.upsertMany(equipmentsToUpdate);
            }

            set({ methodsByEquipment, isLoading: false, initialized: true });
          } catch (error) {
            console.error('[CustomMethodStore] loadMethods failed:', error);
            set({
              error: '加载自定义方案失败',
              isLoading: false,
              initialized: false,
            });
            throw error;
          }
        },

        loadMethodsForEquipment: async equipmentId => {
          try {
            // 先检查内存缓存
            const cached = get().methodsByEquipment[equipmentId];
            if (cached) return cached;

            const data = await customMethodRepository.get(equipmentId);
            if (data && data.methods) {
              const originalMethods = data.methods;
              const methods = originalMethods.map(ensureMethodId);

              // 检查是否发生了迁移
              const hasMigration = originalMethods.some(
                (original, index) => original !== methods[index]
              );

              // 如果发生了迁移，持久化更新
              if (hasMigration) {
                if (process.env.NODE_ENV === 'development') {
                  console.warn(
                    `[CustomMethodStore] 迁移并持久化器具 ${equipmentId} 的方案数据`
                  );
                }
                await customMethodRepository.save({ ...data, methods });
              }

              set(state => ({
                methodsByEquipment: {
                  ...state.methodsByEquipment,
                  [equipmentId]: methods,
                },
              }));

              return methods;
            }

            return [];
          } catch (error) {
            console.error(
              '[CustomMethodStore] loadMethodsForEquipment failed:',
              error
            );
            return [];
          }
        },

        addMethod: async (equipmentId, methodData) => {
          const method = {
            ...methodData,
            id: generateMethodId(),
            timestamp: Date.now(),
          };
          await changeMethods(equipmentId, 'create', current => [
            ...current,
            method,
          ]);
          return method;
        },

        updateMethod: async (
          equipmentId,
          methodId,
          updates,
          expectedRecord
        ) => {
          const methods = await changeMethods(
            equipmentId,
            'update',
            current => {
              const existing = current.find(item => item.id === methodId);
              if (
                !existing ||
                stableSnapshot(existing) !== stableSnapshot(expectedRecord)
              ) {
                throw new RecordConflictError();
              }
              return current.map(item =>
                item.id === methodId
                  ? {
                      ...item,
                      ...updates,
                      id: methodId,
                      timestamp: nextVersion(item.timestamp),
                    }
                  : item
              );
            }
          );
          return methods.find(item => item.id === methodId)!;
        },

        deleteMethod: async (equipmentId, methodId) => {
          try {
            await changeMethods(equipmentId, 'set', current => {
              const next = current.filter(
                item => (item.id || item.name) !== methodId
              );
              if (current.length === next.length)
                throw new RecordConflictError();
              return next;
            });
            return true;
          } catch (error) {
            console.error('[CustomMethodStore] deleteMethod failed:', error);
            return false;
          }
        },

        setMethodsForEquipment: async (equipmentId, methods) => {
          await changeMethods(equipmentId, 'set', () =>
            prepareImportedMethods(methods)
          );
        },

        reorderMethods: async (equipmentId, methods) => {
          await changeMethods(equipmentId, 'reorder', current => {
            const remaining = new Map(
              current.map(item => [item.id || item.name, item])
            );
            const ordered: Method[] = [];
            for (const item of methods) {
              const id = item.id || item.name;
              const latest = remaining.get(id);
              if (latest) ordered.push(latest);
              remaining.delete(id);
            }
            return [...ordered, ...remaining.values()];
          });
        },

        getMethodById: (equipmentId, methodId) => {
          const methods = get().methodsByEquipment[equipmentId] || [];
          return methods.find(m => m.id === methodId);
        },

        getMethodsForEquipment: equipmentId => {
          return get().methodsByEquipment[equipmentId] || [];
        },

        refreshMethods: async () => {
          set({ initialized: false });
          await callStoreActionInMutation(get().loadMethods);
        },
      },
      [
        'loadMethods',
        'loadMethodsForEquipment',
        'addMethod',
        'updateMethod',
        'deleteMethod',
        'setMethodsForEquipment',
        'reorderMethods',
        'refreshMethods',
      ]
    )
  )
);

export function publishMethods(
  equipmentId: string,
  methods: Method[],
  action: 'create' | 'update' | 'delete' | 'set' | 'reorder',
  queued: boolean
) {
  useCustomMethodStore.setState(state => {
    const methodsByEquipment = { ...state.methodsByEquipment };
    if (action !== 'delete') methodsByEquipment[equipmentId] = methods;
    else delete methodsByEquipment[equipmentId];
    return { methodsByEquipment };
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('customMethodDataChanged', {
        detail: {
          action,
          equipmentId,
          methods,
          queued,
        },
      })
    );
  }
}

/**
 * 获取 Store 实例（非 React 环境使用）
 */
export const getCustomMethodStore = () => useCustomMethodStore.getState();

/**
 * 便捷函数：加载所有方案（兼容旧 API）
 */
async function loadCustomMethodsInMutation(): Promise<
  Record<string, Method[]>
> {
  const store = getCustomMethodStore();
  if (!store.initialized) {
    await callStoreActionInMutation(store.loadMethods);
  }
  return getCustomMethodStore().methodsByEquipment;
}

/**
 * 便捷函数：删除方案（兼容旧 API）
 */
async function deleteCustomMethodInMutation(
  equipmentId: string,
  methodId: string
): Promise<boolean> {
  const store = getCustomMethodStore();
  return callStoreActionInMutation(store.deleteMethod, equipmentId, methodId);
}

async function saveCustomMethodInMutation(
  equipmentId: string,
  method: Method,
  original?: Method
): Promise<Method> {
  if (!equipmentId) throw new Error('未选择器具');
  const store = getCustomMethodStore();
  if (!original)
    return callStoreActionInMutation(store.addMethod, equipmentId, method);
  if (!original.id) throw new RecordConflictError();
  return callStoreActionInMutation(
    store.updateMethod,
    equipmentId,
    original.id,
    method,
    original
  );
}

/**
 * 导出器具配置为 JSON 文件
 */
export async function exportEquipmentToFile(
  equipment: CustomEquipment,
  methods?: Method[]
): Promise<void> {
  // 准备导出数据
  const exportData = {
    equipment: {
      ...equipment,
      customPourAnimations: equipment.customPourAnimations || [],
      id: equipment.id,
    },
    methods:
      methods && methods.length > 0
        ? methods.map(method => ({
            ...method,
            id: method.id,
          }))
        : [],
  };

  // 转换为JSON格式
  const jsonData = JSON.stringify(exportData, null, 2);

  await exportJsonFile({
    jsonData,
    fileName: `${equipment.name}_器具配置.json`,
    title: '导出器具配置',
    text: '请选择保存位置',
    dialogTitle: '导出器具配置',
  });
}

// ==================== 向后兼容的别名 ====================

/**
 * @deprecated 使用 exportEquipmentToFile 代替
 */
export const copyEquipmentToClipboard = exportEquipmentToFile;

export const { loadCustomMethods, deleteCustomMethod, saveCustomMethod } =
  coordinateStoreActions(
    {
      loadCustomMethods: loadCustomMethodsInMutation,
      deleteCustomMethod: deleteCustomMethodInMutation,
      saveCustomMethod: saveCustomMethodInMutation,
    },
    ['loadCustomMethods', 'deleteCustomMethod', 'saveCustomMethod']
  );
