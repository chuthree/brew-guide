import { withDataMutation } from '@/lib/data/mutationCoordinator';
/**
 * 远程变更处理器
 *
 * 职责：处理从 Supabase Realtime 接收到的远程数据变更
 *
 * 核心逻辑：
 * 1. 解析 Realtime payload
 * 2. 使用冲突解决器决定是否接受变更
 * 3. 更新本地 IndexedDB
 * 4. 通知 Store 更新 UI
 */

import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import {
  brewingNotePersistence,
  brewingNoteRepository,
  coffeeBeanPersistence,
  coffeeBeanRepository,
  customEquipmentRepository,
  customMethodRepository,
} from '@/lib/data/repositories';
import { SYNC_TABLES, DEFAULT_USER_ID } from '../../syncOperations';
import {
  extractTimestamp,
  shouldAcceptRemoteChange,
} from '../conflictResolver';
import { notifyStoreDelete, notifyStoreUpsert } from './StoreNotifier';
import { offlineQueue } from '../offlineQueue';
import { mergeBeanStock } from '../stock';
import type { RealtimeSyncTable, CloudRecord } from '../types';
import type { BrewingNote } from '@/lib/core/config';
import type { CustomMethodRecord } from '@/lib/data/contracts';
import { methodVersion } from '@/lib/equipment/catalog';
import { readEquipment, readMethods } from '../catalogRecords';
import type { CoffeeBean } from '@/types/app';

async function publishNoteStock(beans: CoffeeBean[]) {
  for (const bean of beans) {
    await notifyStoreUpsert(SYNC_TABLES.COFFEE_BEANS, bean.id, { ...bean });
  }
}

type PostgresPayload = RealtimePostgresChangesPayload<Record<string, unknown>>;

function getLocalConflictRecord(
  table: RealtimeSyncTable,
  recordId: string,
  localRecord: unknown
): { id: string; timestamp?: number } | undefined {
  if (!localRecord) return undefined;

  if (table === SYNC_TABLES.CUSTOM_METHODS) {
    return {
      id: recordId,
      timestamp: methodVersion(localRecord as CustomMethodRecord),
    };
  }

  return localRecord as { id: string; timestamp?: number };
}

/**
 * 远程变更处理器类
 */
export class RemoteChangeHandler {
  /**
   * 处理远程数据变更
   *
   * @param table - 表名
   * @param payload - Realtime payload
   * @param isCurrent - 在 mutation 边界内核验连接身份
   * @returns 是否成功处理
   */
  async handleChange(
    table: RealtimeSyncTable,
    payload: PostgresPayload,
    isCurrent: () => boolean = () => true
  ): Promise<boolean> {
    const newRecord = payload.new as Record<string, unknown> | null;
    const oldRecord = payload.old as Record<string, unknown> | null;
    const recordId = (newRecord?.id as string) || (oldRecord?.id as string);

    if (!recordId) {
      console.warn(`[RemoteHandler] 收到无效的远程变更，缺少 id`);
      return false;
    }

    try {
      const isDelete =
        payload.eventType === 'DELETE' || newRecord?.deleted_at != null;

      return await withDataMutation(async () => {
        if (!isCurrent()) return false;
        if (await offlineQueue.hasPendingDelete(table, recordId)) return false;
        if (isDelete) {
          const isCatalog =
            table === SYNC_TABLES.CUSTOM_EQUIPMENTS ||
            table === SYNC_TABLES.CUSTOM_METHODS;
          if (isCatalog && !newRecord?.deleted_at) return false;
          await this.handleDelete(table, recordId, newRecord, isCurrent);
        } else {
          await this.handleUpsert(table, recordId, newRecord, isCurrent);
        }
        return isCurrent();
      });
    } catch (error) {
      console.error(
        `[RemoteHandler] 处理变更失败 ${table}/${recordId}:`,
        error
      );
      return false;
    }
  }

  /**
   * 处理远程删除
   */
  private async handleDelete(
    table: RealtimeSyncTable,
    recordId: string,
    remoteRecord: Record<string, unknown> | null,
    isCurrent: () => boolean
  ): Promise<void> {
    const localRecord =
      table === SYNC_TABLES.COFFEE_BEANS
        ? await coffeeBeanRepository.get(recordId)
        : table === SYNC_TABLES.CUSTOM_EQUIPMENTS
          ? await customEquipmentRepository.get(recordId)
          : table === SYNC_TABLES.CUSTOM_METHODS
            ? await customMethodRepository.get(recordId)
            : await brewingNoteRepository.get(recordId);
    if (!localRecord) {
      return; // 本地不存在，无需删除
    }

    // 比较时间戳决定是否接受删除
    const deletionVersion =
      table === SYNC_TABLES.CUSTOM_EQUIPMENTS ||
      table === SYNC_TABLES.CUSTOM_METHODS
        ? remoteRecord?.deleted_at
        : remoteRecord?.updated_at;
    const remoteTime = deletionVersion
      ? Date.parse(String(deletionVersion))
      : Date.now();
    const localTime = extractTimestamp(
      getLocalConflictRecord(table, recordId, localRecord)!
    );

    if (isCurrent() && remoteTime >= localTime) {
      if (table === SYNC_TABLES.CUSTOM_EQUIPMENTS) {
        await this.deleteAssociatedMethods(recordId, remoteTime);
        await customEquipmentRepository.delete(recordId);
      } else if (table === SYNC_TABLES.CUSTOM_METHODS) {
        await customMethodRepository.delete(recordId);
      } else if (table === SYNC_TABLES.COFFEE_BEANS) {
        await coffeeBeanPersistence.deleteWithImages(recordId);
      } else {
        const changes = await brewingNotePersistence.deleteWithInventory(
          recordId,
          { origin: 'remote' }
        );
        await publishNoteStock(changes.beans);
      }
      await notifyStoreDelete(table, recordId);
    }
    // 如果本地更新更晚，则忽略远程删除
  }

  /** 删除自定义器具后，清除其方案集合及对应的 Store 状态。 */
  private async deleteAssociatedMethods(
    equipmentId: string,
    deletedAt: number
  ): Promise<void> {
    const current = await customMethodRepository.get(equipmentId);
    if (!current || methodVersion(current) > deletedAt) return;
    await customMethodRepository.delete(equipmentId);
    await notifyStoreDelete(SYNC_TABLES.CUSTOM_METHODS, equipmentId);
  }

  /**
   * 处理远程插入/更新
   */
  private async handleUpsert(
    table: RealtimeSyncTable,
    recordId: string,
    remoteRecord: Record<string, unknown> | null,
    isCurrent: () => boolean
  ): Promise<void> {
    if (!remoteRecord?.data) {
      console.warn(
        `[RemoteHandler] 远程记录缺少 data 字段: ${table}/${recordId}`
      );
      return;
    }

    const remoteData = remoteRecord.data as Record<string, unknown>;
    const localRecord =
      table === SYNC_TABLES.COFFEE_BEANS
        ? await coffeeBeanRepository.get(recordId)
        : table === SYNC_TABLES.CUSTOM_EQUIPMENTS
          ? await customEquipmentRepository.get(recordId)
          : table === SYNC_TABLES.CUSTOM_METHODS
            ? await customMethodRepository.get(recordId)
            : await brewingNoteRepository.get(recordId);

    const cloudRecord: CloudRecord<Record<string, unknown>> = {
      id: recordId,
      user_id: DEFAULT_USER_ID,
      data: remoteData,
      updated_at: remoteRecord.updated_at as string,
      deleted_at: null,
    };

    if (
      isCurrent() &&
      shouldAcceptRemoteChange(
        getLocalConflictRecord(table, recordId, localRecord),
        cloudRecord as CloudRecord<{ id: string; timestamp?: number }>
      )
    ) {
      if (table === SYNC_TABLES.CUSTOM_METHODS) {
        const methods = readMethods(
          recordId,
          remoteData,
          cloudRecord.updated_at
        );
        await customMethodRepository.save(methods);
        await notifyStoreUpsert(table, recordId, methods);
      } else if (table === SYNC_TABLES.CUSTOM_EQUIPMENTS) {
        const equipment = readEquipment(
          recordId,
          remoteData,
          cloudRecord.updated_at
        );
        await customEquipmentRepository.save(equipment);
        await notifyStoreUpsert(table, recordId, { ...equipment });
      } else if (table === SYNC_TABLES.COFFEE_BEANS) {
        const beanForStore = await coffeeBeanPersistence.saveWithImages(
          await mergeBeanStock(
            remoteData as unknown as CoffeeBean,
            localRecord as CoffeeBean | undefined
          ),
          {
            generateThumbnails: false,
          }
        );
        await notifyStoreUpsert(
          table,
          recordId,
          beanForStore as unknown as Record<string, unknown>
        );
      } else if (table === SYNC_TABLES.BREWING_NOTES) {
        const changes = await brewingNotePersistence.saveWithInventory(
          remoteData as unknown as BrewingNote,
          { origin: 'remote' }
        );
        await publishNoteStock(changes.beans);
        await notifyStoreUpsert(table, recordId, { ...changes.note });
      }
    }
    // 如果本地数据更新，则忽略远程变更
  }
}

// 导出单例
export const remoteChangeHandler = new RemoteChangeHandler();
