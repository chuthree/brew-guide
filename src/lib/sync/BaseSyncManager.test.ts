import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BaseSyncManager, type IStorageClient } from './BaseSyncManager';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  importAllData: vi.fn(),
  retainScreenWakeLock: vi.fn<() => () => void>(),
}));
vi.mock('@/lib/hooks/useScreenWakeLock', () => ({
  retainScreenWakeLock: mocks.retainScreenWakeLock,
}));
vi.mock('@/lib/core/storage', () => ({ Storage: mocks }));
vi.mock('@/lib/core/dataManager', () => ({
  DataManager: { importAllData: mocks.importAllData },
}));
vi.mock('@/lib/s3/utils', () => ({
  calculateHash: vi.fn().mockResolvedValue('hash'),
  createFilesMetadataFromData: vi.fn().mockResolvedValue({}),
}));

const document = (name: string) =>
  JSON.stringify({
    data: {
      coffeeBeans: [{ id: 'bean', name }],
      brewingNotes: [],
      customEquipments: [],
      grinders: [],
    },
  });

class Manager extends BaseSyncManager {
  local = document('base');
  constructor(client: IStorageClient) {
    super();
    this.client = client;
    this.baselineKey = 'target';
    this.metadataManager = {
      getRemoteMetadata: vi.fn().mockResolvedValue(null),
      getLocalMetadata: vi.fn().mockResolvedValue(null),
      saveLocalMetadata: vi.fn(),
      saveRemoteMetadata: vi.fn(),
    };
  }
  async initialize() {
    return true;
  }
  enableManualDownload() {
    const files = { 'brew-guide-data.json': {} };
    vi.mocked(this.metadataManager!.getRemoteMetadata).mockResolvedValue({
      files,
    } as never);
    return this.metadataManager!;
  }
  getServiceName() {
    return 'test';
  }
  protected async getFileContent() {
    return this.local;
  }
}

function setup() {
  const client = {
    uploadFile: vi.fn().mockResolvedValue(true),
    readSyncFile: vi.fn().mockResolvedValue(document('remote')),
    getLastDiagnostic: vi.fn(),
    clearDiagnostic: vi.fn(),
    deleteFile: vi.fn(),
    listFilesSimple: vi.fn().mockResolvedValue([]),
    testConnection: vi.fn(),
    downloadFile: vi.fn(),
    copyFile: vi.fn().mockResolvedValue(true),
  };
  return { client, manager: new Manager(client) };
}

describe('safe cloud sync', () => {
  it.each(['download', 'history'])(
    'requires the same confirmation for %s and never records a cancelled replacement',
    async entry => {
      const { manager, client } = setup();
      const metadata = manager.enableManualDownload();
      const content = document('old');
      client.downloadFile.mockResolvedValue(content);
      mocks.importAllData.mockResolvedValue({
        success: false,
        message: '已取消覆盖',
        overwriteStop: 'cancelled',
      });
      if (entry === 'history') {
        await expect(
          manager.restoreFromBackup('backups/mock.json')
        ).rejects.toMatchObject({ reason: 'cancelled' });
      } else {
        await expect(
          manager.sync({ preferredDirection: 'download' })
        ).resolves.toMatchObject({
          success: false,
          overwriteStop: 'cancelled',
          downloadedFiles: 0,
          errors: [],
        });
      }
      expect(mocks.importAllData).toHaveBeenCalledWith(content, {
        preserveDeviceSettings: true,
        confirmOverwrite: true,
        withOverwriteConfirmation: expect.any(Function),
      });
      expect(client.uploadFile).not.toHaveBeenCalled();
      expect(mocks.set).not.toHaveBeenCalled();
      expect(metadata.saveRemoteMetadata).not.toHaveBeenCalled();
      expect(metadata.saveLocalMetadata).not.toHaveBeenCalled();
    }
  );
  it('reports an active sync without recording a completed download', async () => {
    const { manager, client } = setup();
    manager.enableManualDownload();
    client.downloadFile.mockResolvedValue(document('old'));
    mocks.importAllData.mockResolvedValueOnce({
      success: false,
      message: '同步正在进行，请稍后重试',
      overwriteStop: 'busy',
    });
    await expect(
      manager.sync({ preferredDirection: 'download' })
    ).resolves.toMatchObject({
      success: false,
      overwriteStop: 'busy',
      downloadedFiles: 0,
    });
    expect(mocks.set).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.retainScreenWakeLock.mockReturnValue(vi.fn());
    mocks.get.mockResolvedValue(document('base'));
    mocks.importAllData.mockResolvedValue({ success: true });
  });

  it.each([true, false])(
    'releases its lock while overwrite is pending and only reacquires on success (%s)',
    async confirmed => {
      const { client, manager } = setup();
      manager.enableManualDownload();
      client.downloadFile.mockResolvedValue(document('old'));
      const release = vi.fn();
      const finish = vi.fn();
      mocks.retainScreenWakeLock
        .mockReturnValueOnce(release)
        .mockReturnValueOnce(finish);
      mocks.importAllData.mockImplementationOnce(async (_input, options) => {
        expect(release).not.toHaveBeenCalled();
        const consent = await options.withOverwriteConfirmation(async () => {
          expect(release).toHaveBeenCalledOnce();
          expect(mocks.retainScreenWakeLock).toHaveBeenCalledOnce();
          return confirmed;
        });
        expect(consent).toBe(confirmed);
        expect(mocks.retainScreenWakeLock).toHaveBeenCalledTimes(
          confirmed ? 2 : 1
        );
        expect(finish).not.toHaveBeenCalled();
        return consent
          ? { success: true }
          : { success: false, overwriteStop: 'cancelled' };
      });
      await expect(
        manager.sync({ preferredDirection: 'download' })
      ).resolves.toMatchObject({ success: confirmed });
      expect(release).toHaveBeenCalledOnce();
      expect(finish).toHaveBeenCalledTimes(confirmed ? 1 : 0);
    }
  );

  it('does not write either side or advance the baseline on conflict', async () => {
    const { client, manager } = setup();
    manager.local = document('local');
    const result = await manager.sync({ preferredDirection: 'auto' });
    expect(result.conflict).toBe(true);
    expect(client.uploadFile).not.toHaveBeenCalled();
    expect(mocks.importAllData).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('never treats a read error as an empty cloud', async () => {
    const { client, manager } = setup();
    client.readSyncFile.mockRejectedValue(new Error('HTTP 403'));
    expect((await manager.sync()).success).toBe(false);
    expect(client.uploadFile).not.toHaveBeenCalled();
  });

  it('imports a download-only merge without uploading any files', async () => {
    const { client, manager } = setup();
    expect((await manager.sync()).success).toBe(true);
    expect(client.uploadFile).not.toHaveBeenCalled();
    expect(client.copyFile).not.toHaveBeenCalled();
    expect(mocks.importAllData).toHaveBeenCalledOnce();
  });

  it('does not report success or advance the baseline when import fails', async () => {
    const { manager } = setup();
    mocks.importAllData.mockResolvedValue({
      success: false,
      message: '磁盘已满',
    });
    const result = await manager.sync();
    expect(result.success).toBe(false);
    expect(result.message).toContain('磁盘已满');
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'uploads the main file once and reports server copy outcome (%s)',
    async copied => {
      const { client, manager } = setup();
      client.readSyncFile.mockResolvedValue(document('base'));
      manager.local = document('local');
      client.copyFile.mockResolvedValue(copied);
      const result = await manager.sync();
      expect(result.success).toBe(true);
      expect(client.uploadFile.mock.calls).toEqual([
        ['brew-guide-data.json', expect.any(String)],
      ]);
      const content = client.uploadFile.mock.calls[0][1];
      expect(JSON.parse(content)).toMatchObject(JSON.parse(manager.local));
      expect(client.copyFile).toHaveBeenCalledWith(
        'brew-guide-data.json',
        expect.stringMatching(/^backups\/backup-/)
      );
      expect(result.warnings?.length ?? 0).toBe(copied ? 0 : 1);
      expect(mocks.set).toHaveBeenCalledWith('target', content);
    }
  );

  it('does not advance the baseline or copy after a failed first upload', async () => {
    const { client, manager } = setup();
    mocks.get.mockResolvedValue(null);
    client.readSyncFile.mockResolvedValue(null);
    client.uploadFile.mockResolvedValue(false);
    expect((await manager.sync()).success).toBe(false);
    expect(client.uploadFile).toHaveBeenCalledOnce();
    expect(client.copyFile).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
