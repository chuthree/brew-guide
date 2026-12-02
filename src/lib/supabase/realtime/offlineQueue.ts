import { coordinateStoreActions } from '@/lib/data/storeMutationBoundary';
/**
 * 离线操作队列管理器
 *
 * 负责：
 * 1. 离线时将变更存储到 IndexedDB
 * 2. 网络恢复后批量同步
 * 3. 失败重试机制
 *
 * 参考: Workbox Background Sync
 * https://developer.chrome.com/docs/workbox/modules/workbox-background-sync
 */

import { offlineQueueRepository } from '@/lib/data/repositories';
import type { StoredPendingOperation } from '@/lib/data/models';
import type { PendingOperation, RealtimeSyncTable } from './types';
import { isRealtimeSyncTable } from './types';
import { nanoid } from 'nanoid';

/** Narrow a stored row to the operation shape the current processor supports. */
export function isExecutablePendingOperation(
  operation: unknown
): operation is PendingOperation {
  if (
    typeof operation !== 'object' ||
    operation === null ||
    Array.isArray(operation)
  ) {
    return false;
  }

  const record = operation as Record<string, unknown>;
  const hasOwn = (key: string) =>
    Object.prototype.hasOwnProperty.call(record, key);
  const optionalString = (key: string) =>
    !hasOwn(key) ||
    record[key] === undefined ||
    typeof record[key] === 'string';
  const optionalSafeInteger = (key: string) =>
    !hasOwn(key) ||
    record[key] === undefined ||
    (typeof record[key] === 'number' && Number.isSafeInteger(record[key]));

  return (
    typeof record.id === 'string' &&
    isRealtimeSyncTable(record.table) &&
    (record.type === 'upsert' || record.type === 'delete') &&
    typeof record.recordId === 'string' &&
    typeof record.timestamp === 'number' &&
    Number.isSafeInteger(record.timestamp) &&
    typeof record.retryCount === 'number' &&
    Number.isSafeInteger(record.retryCount) &&
    record.retryCount >= 0 &&
    optionalString('lastError') &&
    optionalSafeInteger('failedAt')
  );
}

function operationDiagnostic(operation: unknown): {
  id?: unknown;
  table?: unknown;
  type?: unknown;
} {
  if (typeof operation !== 'object' || operation === null) return {};
  const record = operation as Record<string, unknown>;
  return { id: record.id, table: record.table, type: record.type };
}

/**
 * 离线队列管理器
 */
export class OfflineQueueManager {
  private static instance: OfflineQueueManager | null = null;
  private isProcessing = false;
  private maxRetries = 3;
  private retryInterval = 5000; // 5 秒

  private constructor() {
    // Queue only local read/compute/write sections; processQueue never holds a
    // database lease while awaiting the network or retry delay.
    Object.assign(
      this,
      coordinateStoreActions(
        {
          enqueue: this.enqueue.bind(this),
          dequeue: this.dequeue.bind(this),
          markFailed: this.markFailed.bind(this),
          clear: this.clear.bind(this),
        },
        ['enqueue', 'dequeue', 'markFailed', 'clear']
      )
    );
  }

  static getInstance(): OfflineQueueManager {
    if (!OfflineQueueManager.instance) {
      OfflineQueueManager.instance = new OfflineQueueManager();
    }
    return OfflineQueueManager.instance;
  }

  /**
   * 添加操作到队列
   */
  async enqueue(
    table: RealtimeSyncTable,
    type: 'upsert' | 'delete',
    recordId: string,
    data?: unknown
  ): Promise<void> {
    const operation: PendingOperation = {
      id: nanoid(),
      table,
      type,
      recordId,
      data,
      timestamp: Date.now(),
      retryCount: 0,
    };

    try {
      // 检查是否已有相同记录的操作，如果有则更新
      const existing = await this.findExistingOperation(table, recordId);
      if (existing) {
        // 更新现有操作
        await offlineQueueRepository.update(
          existing.id,
          {
            type,
            data,
            timestamp: Math.max(Date.now(), existing.timestamp + 1),
            retryCount: 0,
            lastError: undefined,
            failedAt: undefined,
          },
          existing.timestamp
        );
      } else {
        // 添加新操作
        await offlineQueueRepository.add(operation);
      }
    } catch (error) {
      console.error('[OfflineQueue] 添加失败:', error);
      throw error;
    }
  }

  /**
   * 查找已存在的操作
   */
  private async findExistingOperation(
    table: RealtimeSyncTable,
    recordId: string
  ): Promise<StoredPendingOperation | undefined> {
    const operations = await offlineQueueRepository.findByTarget(
      table,
      recordId
    );
    return operations[0];
  }

  /**
   * 获取所有待处理的操作
   */
  async getPendingOperations(): Promise<StoredPendingOperation[]> {
    return offlineQueueRepository.listOrdered();
  }

  async getPendingDeleteIds(table: RealtimeSyncTable): Promise<Set<string>> {
    const operations = await this.getPendingOperations();
    return new Set(
      operations
        .filter(
          operation =>
            isExecutablePendingOperation(operation) &&
            operation.table === table &&
            operation.type === 'delete'
        )
        .map(operation => operation.recordId)
    );
  }

  async hasPendingDelete(
    table: RealtimeSyncTable,
    recordId: string
  ): Promise<boolean> {
    const operations = await offlineQueueRepository.findByTarget(
      table,
      recordId
    );
    return operations.some(
      operation =>
        isExecutablePendingOperation(operation) && operation.type === 'delete'
    );
  }

  /**
   * 获取待处理操作数量
   */
  async getPendingCount(): Promise<number> {
    return offlineQueueRepository.count();
  }

  /**
   * 移除已完成的操作
   */
  async dequeue(
    operationId: string,
    expectedTimestamp?: number
  ): Promise<void> {
    try {
      await offlineQueueRepository.delete(operationId, expectedTimestamp);
    } catch (error) {
      console.error('[OfflineQueue] 移除失败:', error);
      throw error;
    }
  }

  /**
   * 标记操作失败（增加重试次数）
   */
  async markFailed(
    operationId: string,
    errorMessage?: string,
    expectedTimestamp?: number
  ): Promise<boolean> {
    try {
      const operation = await offlineQueueRepository.get(operationId);

      if (!operation) return expectedTimestamp !== undefined;
      if (
        expectedTimestamp !== undefined &&
        operation.timestamp !== expectedTimestamp
      )
        return true;

      const retryCount = operation.retryCount + 1;
      const reachedLimit = retryCount >= this.maxRetries;

      await offlineQueueRepository.update(
        operationId,
        {
          retryCount,
          lastError: errorMessage,
          failedAt: reachedLimit ? Date.now() : undefined,
        },
        operation.timestamp
      );

      if (reachedLimit) {
        console.warn(
          `[OfflineQueue] 操作 ${operationId} 超过最大重试次数，已保留等待用户重试`
        );
        return false;
      }

      return true;
    } catch (error) {
      console.error('[OfflineQueue] 标记失败出错:', error);
      return false;
    }
  }

  /**
   * 处理队列（由 RealtimeSyncService 调用）
   *
   * @param processor - 处理单个操作的回调函数
   * @returns 处理结果统计
   */
  async processQueue(
    processor: (operation: PendingOperation) => Promise<boolean>,
    retryExhausted = false,
    isCurrent: () => boolean = () => true
  ): Promise<{
    processed: number;
    failed: number;
    blocked: number;
    firstError?: string;
  }> {
    if (this.isProcessing) {
      return { processed: 0, failed: 0, blocked: 0 };
    }

    this.isProcessing = true;
    let processed = 0;
    let failed = 0;
    let blocked = 0;
    let firstError: string | undefined;

    try {
      const operations = await this.getPendingOperations();

      for (const operation of operations) {
        if (!isCurrent()) break;
        if (!isExecutablePendingOperation(operation)) {
          firstError ??= '当前版本无法处理此离线变更';
          console.error(
            '[OfflineQueue] 存在当前版本无法执行的队列项，已保留:',
            operationDiagnostic(operation)
          );
          blocked++;
          continue;
        }

        if (operation.retryCount >= this.maxRetries && !retryExhausted) {
          firstError ??= operation.lastError || '离线变更已达到重试次数上限';
          blocked++;
          continue;
        }

        try {
          const success = await processor(operation);
          if (!isCurrent()) break;
          if (success) {
            await this.dequeue(operation.id, operation.timestamp);
            processed++;
          } else {
            const canRetry = await this.markFailed(
              operation.id,
              '同步失败，等待下次重试',
              operation.timestamp
            );
            if (!canRetry) {
              failed++;
              blocked++;
            }
          }
        } catch (error) {
          if (!isCurrent()) break;
          console.error(`[OfflineQueue] 处理操作 ${operation.id} 失败:`, error);
          const message =
            error instanceof Error ? error.message : String(error);
          firstError ??= message;
          const canRetry = await this.markFailed(
            operation.id,
            message,
            operation.timestamp
          );
          if (!canRetry) {
            blocked++;
          }
          failed++;
        }
      }
    } finally {
      this.isProcessing = false;
    }

    return { processed, failed, blocked, firstError };
  }

  /**
   * 清空队列
   */
  async clear(): Promise<void> {
    try {
      await offlineQueueRepository.clear();
    } catch (error) {
      console.error('[OfflineQueue] 清空队列失败:', error);
    }
  }

  /**
   * 配置重试参数
   */
  configure(options: { maxRetries?: number; retryInterval?: number }): void {
    if (options.maxRetries !== undefined) {
      this.maxRetries = options.maxRetries;
    }
    if (options.retryInterval !== undefined) {
      this.retryInterval = options.retryInterval;
    }
  }

  /**
   * 获取重试间隔
   */
  getRetryInterval(): number {
    return this.retryInterval;
  }
}

// 导出单例
export const offlineQueue = OfflineQueueManager.getInstance();
