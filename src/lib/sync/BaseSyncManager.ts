/**
 * 统一的同步管理器基类
 * S3 和 WebDAV 都继承此类，确保逻辑完全一致
 *
 * 支持三方合并同步，并保留手动上传/下载
 */

import { Storage } from '@/lib/core/storage';
import { equipmentList } from '@/lib/core/config';
import { createFilesMetadataFromData, generateDeviceId } from '@/lib/s3/utils';

import type {
  SyncResult,
  SyncMetadataV2,
  FileMetadata,
  SyncOptions,
  BackupRecord,
} from '@/lib/s3/types';
import { BackupManager } from './BackupManager';
import { OverwriteStop } from '@/lib/data/overwriteStop';
import { retainScreenWakeLock } from '@/lib/hooks/useScreenWakeLock';
import { formatSyncDiagnostic, type SyncDiagnostic } from './types';
import { syncDataEqual, mergeSyncData, parseSyncDocument } from './mergeData';
import { useSyncStatusStore } from '@/lib/stores/syncStatusStore';

/**
 * 存储客户端接口 - S3 和 WebDAV 客户端都需要实现这个接口
 */
export interface IStorageClient {
  testConnection(): Promise<boolean>;
  getLastDiagnostic?(): SyncDiagnostic | null;
  clearDiagnostic?(): void;
  uploadFile(
    key: string,
    content: string
  ): Promise<boolean | { success: false; error: string }>;
  readSyncFile(key: string): Promise<string | null>;
  downloadFile(key: string): Promise<string | null>;
  deleteFile(key: string): Promise<boolean>;
  listFilesSimple(
    prefix: string
  ): Promise<{ key: string; lastModified?: Date }[]>;
  copyFile(source: string, destination: string): Promise<boolean>;
}

/**
 * 元数据管理器接口
 */
export interface IMetadataManager {
  getRemoteMetadata(): Promise<SyncMetadataV2 | null>;
  getLocalMetadata(): Promise<SyncMetadataV2 | null>;
  saveLocalMetadata(metadata: SyncMetadataV2): Promise<void>;
  saveRemoteMetadata(metadata: SyncMetadataV2): Promise<void>;
}

function beginTransferWakeLock() {
  let release: (() => void) | undefined = retainScreenWakeLock();
  const stop = () => {
    release?.();
    release = undefined;
  };
  return {
    stop,
    async duringConfirmation(confirm: () => Promise<boolean>) {
      // Waiting on the drawer or the system save picker is not a transfer.
      stop();
      const confirmed = await confirm();
      if (confirmed) release = retainScreenWakeLock();
      return confirmed;
    },
  };
}

type TransferWakeLock = ReturnType<typeof beginTransferWakeLock>;

function lookupConflictValue(
  root: Record<string, unknown> | undefined,
  path: string
): unknown {
  if (!root) return undefined;
  const match = path.match(/^([^[]+)\[([^\]]+)\]$/);
  if (match) {
    const [, collection, id] = match;
    let rows: unknown = root[collection];
    if (collection.startsWith('customMethodsByEquipment.')) {
      const equipmentId = collection.slice('customMethodsByEquipment.'.length);
      const methods = root.customMethodsByEquipment;
      rows =
        methods && typeof methods === 'object' && !Array.isArray(methods)
          ? (methods as Record<string, unknown>)[equipmentId]
          : undefined;
    }
    return Array.isArray(rows)
      ? rows.find(
          row =>
            row &&
            typeof row === 'object' &&
            (row as Record<string, unknown>).id === id
        )
      : undefined;
  }
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (!current || typeof current !== 'object' || Array.isArray(current))
      return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function describeConflictStructure(
  path: string,
  baseData: Record<string, unknown> | undefined,
  localData: Record<string, unknown>,
  remoteData: Record<string, unknown> | undefined
): string {
  const before = lookupConflictValue(baseData, path);
  const left = lookupConflictValue(localData, path);
  const right = lookupConflictValue(remoteData, path);
  const kind = !baseData
    ? 'no-base'
    : left === undefined
      ? 'local-deleted'
      : right === undefined
        ? 'remote-deleted'
        : before === undefined
          ? 'both-added'
          : 'edit-edit';
  let diffFields = '';
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const leftObj = left as Record<string, unknown>;
    const rightObj = right as Record<string, unknown>;
    const keys = [
      ...new Set([...Object.keys(leftObj), ...Object.keys(rightObj)]),
    ].filter(key => !syncDataEqual(leftObj[key], rightObj[key]));
    if (keys.length > 0) {
      diffFields = `, diffFields=[${keys.slice(0, 10).join(',')}${keys.length > 10 ? ',...' : ''}]`;
    }
  }
  return `${path} (kind=${kind}, hasBase=${Boolean(baseData)}${diffFields})`;
}

/**
 * 同步管理器基类
 */
export abstract class BaseSyncManager {
  protected client: IStorageClient | null = null;
  protected metadataManager: IMetadataManager | null = null;
  protected syncInProgress = false;
  protected deviceId: string = '';
  protected baselineKey = '';
  private backupManager: BackupManager | null = null;

  /**
   * 子类需要实现：初始化客户端和元数据管理器
   */
  abstract initialize(config: unknown): Promise<boolean>;

  /**
   * 子类需要实现：获取服务名称（用于日志）
   */
  abstract getServiceName(): string;

  /**
   * 获取备份管理器（延迟初始化）
   */
  private getBackupManager(): BackupManager {
    if (!this.backupManager) {
      this.backupManager = new BackupManager(this.getServiceName());
    }
    return this.backupManager;
  }

  /**
   * 执行同步或手动覆盖
   */
  async sync(options: SyncOptions = {}): Promise<SyncResult> {
    if (useSyncStatusStore.getState().manualSyncInProgress) {
      return this.createErrorResult('同步正在进行中', [
        '同步正在进行中，请稍后再试',
      ]);
    }

    if (!this.client || !this.metadataManager) {
      return this.createErrorResult('同步管理器未初始化', [
        `${this.getServiceName()} 同步管理器未正确初始化`,
      ]);
    }

    this.syncInProgress = true;
    const wakeLock = beginTransferWakeLock();
    useSyncStatusStore.getState().setManualSyncInProgress(true);
    const debugLogs: string[] = [];
    const addLog = (msg: string) => {
      debugLogs.push(`[${new Date().toISOString()}] ${msg}`);
      console.warn(`📝 [${this.getServiceName()}] ${msg}`);
    };
    const addLogLines = (lines: string[]) => {
      lines.forEach(line => {
        debugLogs.push(line ? `[${new Date().toISOString()}] ${line}` : '');
      });
    };

    const result: SyncResult = {
      success: false,
      message: '',
      uploadedFiles: 0,
      downloadedFiles: 0,
      errors: [],
      debugLogs: [],
    };

    try {
      this.client.clearDiagnostic?.();
      addLog(`开始同步，方向: ${options.preferredDirection || 'auto'}`);

      if (options.preferredDirection === 'upload') {
        await this.performUpload(
          result,
          await this.metadataManager.getRemoteMetadata(),
          addLog
        );
      } else if (options.preferredDirection === 'download') {
        await this.performDownload(
          result,
          await this.metadataManager.getRemoteMetadata(),
          addLog,
          wakeLock
        );
      } else {
        await this.performMerge(result, addLog);
      }

      this.appendResultDiagnostics(result, addLogLines);
      result.debugLogs = debugLogs;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '未知错误';
      result.success = false;
      addLog(`同步异常: ${errorMsg}`);
      result.errors.push(`同步失败: ${errorMsg}`);
      result.message = errorMsg;
      this.appendResultDiagnostics(result, addLogLines);
      result.debugLogs = debugLogs;
    } finally {
      wakeLock.stop();
      this.syncInProgress = false;
      useSyncStatusStore.getState().setManualSyncInProgress(false);
    }

    return result;
  }

  protected async setSyncTarget(target: string[]): Promise<void> {
    const { calculateHash } = await import('@/lib/s3/utils');
    this.baselineKey = `cloud-sync-base-v1:${await calculateHash(JSON.stringify(target))}`;
  }

  private async backupUploadedFile(
    key: string,
    hash: string,
    result: SyncResult,
    addLog: (msg: string) => void,
    lastBackupHash?: string
  ) {
    if (
      !(await this.getBackupManager().performBackupAfterUpload(
        this.client!,
        key,
        hash,
        lastBackupHash
      ))
    ) {
      const warning = '主文件已上传，但云端历史备份维护失败';
      result.warnings = [...(result.warnings ?? []), warning];
      addLog(warning);
    }
  }

  private async performMerge(
    result: SyncResult,
    addLog: (message: string) => void
  ): Promise<void> {
    const key = 'brew-guide-data.json';
    const localContent = await this.getFileContent(key);
    if (!localContent) throw new Error('无法读取本地数据');
    const local = parseSyncDocument(localContent);
    // Release image-heavy baseline copies before the remaining async work.
    let baseline = await Storage.get(this.baselineKey);
    let base = baseline ? parseSyncDocument(baseline) : undefined;
    baseline = null;
    const remoteFile = await this.client!.readSyncFile(key);
    if (remoteFile === null && base)
      throw new Error('云端同步文件已被删除，请先确认云端目录或使用手动上传');
    const remote =
      remoteFile === null ? undefined : parseSyncDocument(remoteFile);
    const merged = remote
      ? mergeSyncData(base?.data, local.data, remote.data)
      : { data: local.data, conflicts: [] };
    if (merged.conflicts.length) {
      addLog(
        `冲突诊断 (hasBase=${Boolean(base)}): ${merged.conflicts
          .slice(0, 10)
          .map(path =>
            describeConflictStructure(path, base?.data, local.data, remote?.data)
          )
          .join('; ')}`
      );
      base = undefined;
      result.conflict = true;
      result.message = `有 ${merged.conflicts.length} 项数据在本机和云端不一致，无法自动合并。本次同步已停止，未覆盖任何数据。请先保留两边备份；不确定保留哪一份时，请复制下方日志寻求帮助，不要直接上传或下载覆盖。`;
      result.errors = merged.conflicts.map(path => {
        const match = path.match(/^([^[]+)\[([^\]]+)\]$/);
        const labels: Record<string, string> = {
          coffeeBeans: '咖啡豆',
          brewingNotes: '冲煮记录',
          customEquipments: '器具',
          grinders: '磨豆机',
          brewGuideSettings: '应用设置',
          customPresets: '自定义预设',
          roasterConfigs: '烘焙商配置',
        };
        const findName = (rows: unknown, id: string) =>
          Array.isArray(rows)
            ? rows.find(row => row.id === id)?.name
            : undefined;
        const collection = match?.[1] ?? path.split('.')[0];
        const equipmentId = collection.startsWith('customMethodsByEquipment.')
          ? collection.slice('customMethodsByEquipment.'.length)
          : undefined;
        let label = labels[collection] ?? '同步数据';
        if (match && equipmentId) {
          const localMethods = local.data.customMethodsByEquipment as Record<
            string,
            unknown
          >;
          const remoteMethods = remote?.data.customMethodsByEquipment as Record<
            string,
            unknown
          >;
          const equipmentName =
            findName(local.data.customEquipments, equipmentId) ||
            findName(remote?.data.customEquipments, equipmentId) ||
            equipmentList.find(equipment => equipment.id === equipmentId)
              ?.name ||
            equipmentId;
          const methodName =
            findName(localMethods[equipmentId], match[2]) ||
            findName(remoteMethods[equipmentId], match[2]) ||
            match[2];
          label = `「${equipmentName}」的冲煮方案「${methodName}」`;
        } else if (match) {
          const name =
            findName(local.data[collection], match[2]) ||
            findName(remote?.data[collection], match[2]) ||
            match[2];
          label = `${label}「${name}」`;
        }
        return `${label}：本机与云端的修改或删除不一致。\n排查路径：${path}`;
      });
      return;
    }
    base = undefined;
    const content = JSON.stringify({ ...local, data: merged.data });
    const upload = !remote || !syncDataEqual(remote.data, merged.data);
    const download = !syncDataEqual(local.data, merged.data);

    if (upload || download) {
      const latest = await this.getFileContent(key);
      if (
        !latest ||
        !syncDataEqual(parseSyncDocument(latest).data, local.data)
      ) {
        throw new Error('同步期间本地数据发生变化，请重试');
      }
    }
    if (upload) {
      const uploaded = await this.client!.uploadFile(key, content);
      if (uploaded !== true) {
        throw new Error(
          `合并写入失败：${typeof uploaded === 'object' ? uploaded.error : '请求失败'}`
        );
      }
      result.uploadedFiles = 1;
      const { calculateHash } = await import('@/lib/s3/utils');
      await this.backupUploadedFile(
        key,
        await calculateHash(content),
        result,
        addLog
      );
    }
    if (download) {
      const { DataManager } = await import('@/lib/core/dataManager');
      const imported = await DataManager.importAllData(content, {
        preserveDeviceSettings: true,
        expectedSyncData: local.data,
      });
      if (!imported.success) throw new Error(imported.message);
      result.downloadedFiles = 1;
    }
    await Storage.set(this.baselineKey, content);
    const files = await createFilesMetadataFromData({
      [key]: JSON.parse(content),
    });
    if (!(await this.updateMetadataAfterSync(files, addLog))) {
      throw new Error('数据已同步，但同步状态保存失败，请重试');
    }
    result.success = true;
    result.message = upload || download ? '数据同步完成' : '数据已是最新';
  }

  /**
   * 执行上传
   */
  private async performUpload(
    result: SyncResult,
    remoteMetadata: SyncMetadataV2 | null,
    addLog: (msg: string) => void
  ): Promise<void> {
    addLog('执行强制上传');

    // 获取本地数据
    const content = await this.getFileContent('brew-guide-data.json');
    if (!content) {
      result.message = '上传失败：本地没有可上传的数据';
      result.errors.push('获取本地数据失败');
      return;
    }

    const { calculateHash } = await import('@/lib/s3/utils');
    const hash = await calculateHash(content);
    const localFilesMetadata = await createFilesMetadataFromData({
      'brew-guide-data.json': JSON.parse(content),
    });

    // 1. 先上传主文件
    addLog('正在上传主文件...');
    const uploadResult = await this.client!.uploadFile(
      'brew-guide-data.json',
      content
    );
    if (uploadResult !== true) {
      const errorDetail =
        typeof uploadResult === 'object' ? uploadResult.error : '未知错误';
      const errorMsg = `上传 brew-guide-data.json 失败: ${errorDetail}`;
      result.errors.push(errorMsg);
      result.message = errorMsg;
      return;
    }
    result.uploadedFiles = 1;
    addLog('主文件上传成功');

    // 2. 通过服务器端复制创建备份（不消耗客户端带宽）
    addLog('正在创建备份...');
    const lastBackupHash = remoteMetadata?.backupHistory?.slice(-1)[0]?.hash;
    await this.backupUploadedFile(
      'brew-guide-data.json',
      hash,
      result,
      addLog,
      lastBackupHash
    );

    // 3. 更新元数据
    const metadataUpdated = await this.updateMetadataAfterSync(
      localFilesMetadata,
      addLog
    );
    if (!metadataUpdated) {
      result.message = '上传失败：主文件已上传，但同步元数据更新失败';
      result.errors.push(
        '同步元数据更新失败，云端主文件可能已写入，请查看请求诊断后重试上传'
      );
      return;
    }
    addLog('元数据更新完成');

    result.success = true;
    result.message = `已上传 ${result.uploadedFiles} 个文件`;
    await Storage.set(this.baselineKey, content);
  }

  /**
   * 执行下载
   */
  private async performDownload(
    result: SyncResult,
    remoteMetadata: SyncMetadataV2 | null,
    addLog: (msg: string) => void,
    wakeLock: TransferWakeLock
  ): Promise<void> {
    addLog('执行强制下载');

    if (!remoteMetadata || Object.keys(remoteMetadata.files).length === 0) {
      result.message = '下载失败：云端没有数据';
      result.success = false;
      return;
    }

    // 下载文件
    const keys = Object.keys(remoteMetadata.files);
    if (
      keys.length !== 1 ||
      !['brew-guide-data.json', 'brew-guide-data'].includes(keys[0])
    ) {
      throw new Error('云端文件列表不是单份完整备份，已停止覆盖');
    }
    for (const [key] of Object.entries(remoteMetadata.files)) {
      try {
        addLog(`正在下载: ${key}`);
        const content = await this.client!.downloadFile(key);
        if (!content) {
          result.errors.push(`下载 ${key} 失败`);
          continue;
        }
        addLog(`下载完成，正在导入: ${key}`);
        await this.saveFileContent(key, content, wakeLock);
        if (key === 'brew-guide-data.json' || key === 'brew-guide-data') {
          addLog('导入完成，正在保存同步基线');
          await Storage.set(this.baselineKey, content);
        }
        result.downloadedFiles++;
        addLog(`下载成功: ${key}`);
      } catch (error) {
        if (error instanceof OverwriteStop) {
          result.overwriteStop = error.reason;
          result.message = error.message;
          return;
        }
        const errorMsg = error instanceof Error ? error.message : String(error);
        result.errors.push(`下载 ${key} 失败: ${errorMsg}`);
      }
    }

    if (result.errors.length > 0) {
      result.success = false;
      result.message = `下载未完成，有 ${result.errors.length} 个错误`;
      addLog('下载或本地保存失败，未更新同步元数据');
      return;
    }

    // 更新元数据
    const metadataUpdated = await this.updateMetadataAfterSync(
      remoteMetadata.files,
      addLog
    );
    if (metadataUpdated) {
      addLog('元数据更新完成');
    } else {
      result.errors.push('同步元数据更新失败，本地数据已写入但同步状态未保存');
    }

    result.success = result.errors.length === 0;
    result.message = result.success
      ? `已下载 ${result.downloadedFiles} 个文件`
      : `下载完成但有 ${result.errors.length} 个错误`;
  }

  /**
   * 更新同步后的元数据
   */
  private async updateMetadataAfterSync(
    files: Record<string, FileMetadata>,
    addLog?: (msg: string) => void
  ): Promise<boolean> {
    if (!this.metadataManager) return false;

    try {
      const metadata: SyncMetadataV2 = {
        version: '2.0.0',
        lastSyncTime: Date.now(),
        deviceId: this.deviceId,
        files,
        deletedFiles: [],
      };

      await this.metadataManager.saveLocalMetadata(metadata);
      await this.metadataManager.saveRemoteMetadata(metadata);
      return true;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      console.error(`❌ [${this.getServiceName()}] 更新元数据失败:`, error);
      addLog?.(`元数据更新失败: ${errorMsg}`);
      return false;
    }
  }

  /**
   * 获取文件内容
   */
  protected async getFileContent(key: string): Promise<string | null> {
    try {
      if (key === 'brew-guide-data.json' || key === 'brew-guide-data') {
        const { DataManager } = await import('@/lib/core/dataManager');
        return await DataManager.exportAllData({
          excludeDeviceSettings: true,
          strict: true,
        });
      }
      return await Storage.get(key);
    } catch (error) {
      console.error(`获取文件 ${key} 内容失败:`, error);
      return null;
    }
  }

  /**
   * 保存文件内容
   */
  protected async saveFileContent(
    key: string,
    content: string,
    wakeLock: TransferWakeLock
  ): Promise<void> {
    if (key === 'brew-guide-data.json' || key === 'brew-guide-data') {
      const { DataManager } = await import('@/lib/core/dataManager');
      const imported = await DataManager.importAllData(content, {
        preserveDeviceSettings: true,
        confirmOverwrite: true,
        withOverwriteConfirmation: wakeLock.duringConfirmation,
      });
      if (imported.overwriteStop)
        throw new OverwriteStop(imported.message, imported.overwriteStop);
      if (!imported.success) throw new Error(imported.message);
    } else {
      await Storage.set(key, content);
    }
  }

  /**
   * 获取或创建设备 ID
   */
  protected async getOrCreateDeviceId(): Promise<string> {
    let deviceId = await Storage.get('device-id');
    if (!deviceId) {
      deviceId = await generateDeviceId();
      await Storage.set('device-id', deviceId);
    }
    return deviceId;
  }

  /**
   * 创建错误结果
   */
  private createErrorResult(message: string, errors: string[]): SyncResult {
    return {
      success: false,
      message,
      uploadedFiles: 0,
      downloadedFiles: 0,
      errors,
    };
  }

  private appendResultDiagnostics(
    result: SyncResult,
    addLogLines: (lines: string[]) => void
  ): void {
    if (!result.success && result.message) {
      addLogLines(['', '--- 同步结果 ---', result.message]);
    }

    if (result.errors.length > 0) {
      addLogLines([
        '',
        `--- 错误详情 (${result.errors.length} 项) ---`,
        ...result.errors.map((error, index) => `${index + 1}. ${error}`),
      ]);
    }

    if (result.warnings && result.warnings.length > 0) {
      addLogLines([
        '',
        `--- 警告 (${result.warnings.length} 项) ---`,
        ...result.warnings.map((warning, index) => `${index + 1}. ${warning}`),
      ]);
    }

    if (
      !result.success ||
      result.errors.length > 0 ||
      result.warnings?.length
    ) {
      const diagnostic = this.client?.getLastDiagnostic?.() ?? null;
      const diagnosticLines = formatSyncDiagnostic(diagnostic);
      if (diagnosticLines.length > 0) {
        addLogLines(['', ...diagnosticLines]);
      }
    }
  }

  /**
   * 获取最后同步时间
   */
  async getLastSyncTime(): Promise<Date | null> {
    if (!this.metadataManager) return null;
    const metadata = await this.metadataManager.getLocalMetadata();
    return metadata?.lastSyncTime ? new Date(metadata.lastSyncTime) : null;
  }

  /**
   * 检查同步状态
   */
  isSyncInProgress(): boolean {
    return this.syncInProgress;
  }

  /**
   * 获取可用备份列表（直接从服务器扫描）
   */
  async listBackups(): Promise<BackupRecord[]> {
    if (!this.client) throw new Error('同步客户端未初始化');
    this.client.clearDiagnostic?.();
    return this.getBackupManager().listBackupsFromServer(this.client);
  }

  /**
   * 从备份恢复数据
   */
  async restoreFromBackup(backupKey: string): Promise<void> {
    if (!this.client) throw new Error('同步客户端未初始化');
    if (useSyncStatusStore.getState().manualSyncInProgress)
      throw new Error('同步正在进行中，请稍后恢复备份');

    const wakeLock = beginTransferWakeLock();
    useSyncStatusStore.getState().setManualSyncInProgress(true);
    try {
      this.client.clearDiagnostic?.();
      const content = await this.getBackupManager().restoreBackup(
        this.client,
        backupKey
      );
      await this.saveFileContent('brew-guide-data.json', content, wakeLock);
      console.warn(
        `✅ [${this.getServiceName()}] 数据已从备份恢复: ${backupKey}`
      );
    } finally {
      wakeLock.stop();
      useSyncStatusStore.getState().setManualSyncInProgress(false);
    }
  }
}
