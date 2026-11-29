import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const storageSet = vi.fn(async (key: string) => {
    if (key === 'brewingNotes' || key === 'coffeeBeans') {
      throw new Error(
        `${key} 不支持通过 Storage.set 写入，请使用 DataManager 的显式导入流程`
      );
    }
  });

  return {
    storageSet,
    settings: {
      activeSyncType: 's3',
      s3Sync: { bucket: 'local' },
      webdavSync: { url: 'local' },
      supabaseSync: { enabled: true },
      supabaseBackupProvider: 's3',
      textZoomLevel: 110,
    },
    importedSettings: vi.fn(),
    importedPlan: vi.fn(),
    streamedRecord: vi.fn(),
    countBeans: vi.fn(async () => 0),
    syncActive: false,
    normalizeCoffeeBeans: vi.fn((beans: unknown[]) => beans),
    replaceCoffeeBeansWithSplitImages: vi.fn(
      (_records: unknown, _options: unknown) => Promise.resolve(true)
    ),
    replaceBrewingNotesWithSplitImages: vi.fn(
      (_records: unknown, _options: unknown) => Promise.resolve(true)
    ),
    replaceGrinders: vi.fn((_records: unknown) => Promise.resolve()),
    exportCoffeeBeansWithImages: vi.fn(() => Promise.resolve([])),
    exportBrewingNotesWithImages: vi.fn(() => Promise.resolve([])),
    clearLegacySettings: vi.fn(() => Promise.resolve()),
    clearCustomEquipments: vi.fn(() => Promise.resolve()),
    clearCustomMethods: vi.fn(() => Promise.resolve()),
    clearGrinders: vi.fn(() => Promise.resolve()),
    clearAppSettings: vi.fn(() => Promise.resolve()),
    validateCoffeeBeans: vi.fn(() => Promise.resolve()),
    validateBrewingNotes: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('@/lib/core/config', () => ({
  APP_VERSION: 'test',
}));

vi.mock('@/lib/app/runtime', () => ({
  detectAppRuntime: vi.fn(() => ({
    runtime: 'web',
    capacitorPlatform: null,
  })),
}));

vi.mock('@/lib/core/storage', () => ({
  Storage: {
    set: mocks.storageSet,
    get: vi.fn(() => Promise.resolve(null)),
    remove: vi.fn(() => Promise.resolve()),
    keys: vi.fn(() => Promise.resolve([])),
  },
}));

vi.mock('@/lib/stores/settingsStore', () => ({
  useSettingsStore: { setState: vi.fn() },
  getRoasterConfigsSync: vi.fn(() => []),
  getSettingsStore: vi.fn(() => ({
    settings: mocks.settings,
    loadSettings: vi.fn(() => Promise.resolve()),
    importSettings: vi.fn(() => Promise.resolve()),
    updateRoasterConfig: vi.fn(() => Promise.resolve()),
  })),
  defaultSettings: {},
  normalizeImportedSettings: (settings: unknown) => settings,
}));

vi.mock('@/lib/stores/coffeeBeanStore', () => ({
  getCoffeeBeanStore: vi.fn(() => ({
    refreshBeans: vi.fn(() => Promise.resolve()),
    setBeans: vi.fn(),
  })),
}));

vi.mock('@/lib/stores/brewingNoteStore', () => ({
  getBrewingNoteStore: vi.fn(() => ({ setNotes: vi.fn() })),
}));

vi.mock('@/lib/stores/customEquipmentStore', () => ({
  getCustomEquipmentStore: vi.fn(() => ({ setEquipments: vi.fn() })),
}));

vi.mock('@/lib/stores/customMethodStore', () => ({
  getCustomMethodStore: vi.fn(() => ({
    loadMethods: vi.fn(() => Promise.resolve()),
  })),
}));

vi.mock('@/lib/stores/grinderStore', () => ({
  getGrinderStore: vi.fn(() => ({
    refreshGrinders: vi.fn(() => Promise.resolve()),
    setGrinders: vi.fn(),
  })),
}));

vi.mock('@/lib/stores/syncStatusStore', () => ({
  getSyncStatusStore: () => ({
    supabaseSyncProgress: { active: mocks.syncActive },
  }),
  useSyncStatusStore: {
    getState: () => ({ reset: vi.fn() }),
    setState: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/realtime', () => ({
  getRealtimeSyncService: () => ({
    disconnect: vi.fn(() => Promise.resolve()),
  }),
}));

vi.mock('@/lib/supabase/realtime/conflictResolver', () => ({
  clearLastSyncTime: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/utils/coffeeBeanUtils', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/utils/coffeeBeanUtils')>()),
  normalizeCoffeeBeans: mocks.normalizeCoffeeBeans,
}));

vi.mock('@/lib/app/dataIntegrity', () => ({
  markExpectedCoreDataMutation: vi.fn(),
}));

vi.mock('@/lib/utils/roasterMigration', () => ({
  migrateRoasterField: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/data/repositories', () => ({
  dataImportPersistence: {
    importData: async (
      plan: import('@/lib/data/importData').DataImportPlan
    ) => {
      mocks.importedPlan(plan);
      if (plan.streamed)
        for await (const record of plan.streamed.records)
          mocks.streamedRecord(record);
      if (plan.settings) mocks.importedSettings(plan.settings);
      if (plan.coffeeBeans)
        await mocks.replaceCoffeeBeansWithSplitImages(plan.coffeeBeans, {
          allowDestructiveReplace: true,
        });
      if (plan.brewingNotes)
        await mocks.replaceBrewingNotesWithSplitImages(plan.brewingNotes, {
          allowDestructiveReplace: true,
        });
      if (plan.grinders) await mocks.replaceGrinders(plan.grinders);
    },
  },
  appSettingsRepository: {
    get: vi.fn(),
    clear: mocks.clearAppSettings,
    save: vi.fn(() => Promise.resolve()),
  },
  brewingNoteRepository: { count: async () => 0 },
  coffeeBeanRepository: { count: mocks.countBeans },
  customEquipmentRepository: {
    count: async () => 0,
    list: async () => [],
    clear: mocks.clearCustomEquipments,
  },
  customMethodRepository: {
    count: async () => 0,
    list: async () => [],
    clear: mocks.clearCustomMethods,
  },
  grinderRepository: {
    count: async () => 0,
    list: async () => [],
    clear: mocks.clearGrinders,
    replaceAll: mocks.replaceGrinders,
  },
  legacySettingsRepository: {
    clear: mocks.clearLegacySettings,
  },
  offlineQueueRepository: {
    clear: vi.fn(() => Promise.resolve()),
  },
  imageSourcePayloadValidator: {
    validateCoffeeBeans: mocks.validateCoffeeBeans,
    validateBrewingNotes: mocks.validateBrewingNotes,
  },
  coffeeBeanImageRepository: {
    exportAll: mocks.exportCoffeeBeansWithImages,
    getRecordCounts: vi.fn(() =>
      Promise.resolve({ records: 0, thumbnails: 0 })
    ),
  },
  coffeeBeanPersistence: {
    replaceAllWithImages: mocks.replaceCoffeeBeansWithSplitImages,
    clearWithImages: vi.fn(),
  },
  brewingNoteImageRepository: {
    exportAll: mocks.exportBrewingNotesWithImages,
    getRecordCounts: vi.fn(() =>
      Promise.resolve({ records: 0, thumbnails: 0 })
    ),
  },
  brewingNotePersistence: {
    replaceAllWithImages: mocks.replaceBrewingNotesWithSplitImages,
    clearWithImages: vi.fn(),
  },
}));

vi.mock('@/lib/app/crashDiagnostics', () => ({
  recordCrashOperationStep: vi.fn(),
}));

import { DataManager } from './dataManager';
import { useOverwriteConfirmation } from '@/lib/data/overwriteBackup';

describe('覆盖导入', () => {
  it.each(['fresh', 'cancel', 'busy', 'confirm'])('%s', async scenario => {
    vi.clearAllMocks();
    mocks.countBeans.mockResolvedValueOnce(scenario === 'fresh' ? 0 : 1);
    mocks.syncActive = scenario === 'busy';
    const snapshot = vi.spyOn(DataManager, 'exportAllData');
    try {
      const result = DataManager.importAllData('{"data":{"coffeeBeans":[]}}', {
        confirmOverwrite: true,
      });
      if (scenario !== 'fresh') {
        await vi.waitFor(() =>
          expect(useOverwriteConfirmation.getState().pending).toBeTruthy()
        );
        const pending = useOverwriteConfirmation.getState().pending!;
        if (scenario === 'cancel') pending.cancel();
        else pending.confirm();
      }
      const outcome = await result;
      const success = scenario === 'fresh' || scenario === 'confirm';
      expect(outcome.success).toBe(success);
      expect(outcome.overwriteStop).toBe(
        scenario === 'cancel'
          ? 'cancelled'
          : scenario === 'busy'
            ? 'busy'
            : undefined
      );
      expect(mocks.replaceCoffeeBeansWithSplitImages).toHaveBeenCalledTimes(
        success ? 1 : 0
      );
      expect(snapshot).not.toHaveBeenCalled();
    } finally {
      mocks.syncActive = false;
      snapshot.mockRestore();
    }
  });
});

describe('DataManager.exportAllData upgrade snapshot', () => {
  it('stores duplicate legacy payloads by reference and preserves the complete raw snapshot', async () => {
    const image = `data:image/png;base64,${'A'.repeat(4096)}`;
    const cachedBean = { id: 'bean-1', image };
    const bean = { ...cachedBean, unknownField: 'preserved' };
    const note = { id: 'note-1', image, coffeeBean: cachedBean };
    const raw = {
      active: {
        coffeeBeans: { status: 'present', records: [bean] },
        brewingNotes: { status: 'present', records: [note] },
        coffeeBeanImages: {
          status: 'present',
          records: [{ beanId: bean.id, image, updatedAt: 123 }],
        },
        pendingOperations: { records: [{ id: 'pending-1' }] },
      },
      historical: { yearlyReports: { records: [{ id: 'report-1' }] } },
      localStorage: { 'unknown/key': 'retained' },
    };
    const snapshot = {
      coffeeBeans: [bean],
      brewingNotes: [note],
      legacyIndexedDB: raw,
    };
    const json = await DataManager.exportAllData({ snapshot });
    const { data } = JSON.parse(json);
    expect(data.coffeeBeans).toEqual([bean]);
    expect(data.brewingNotes).toEqual([{ id: note.id, image }]);
    const supplement = data.legacyIndexedDB;
    expect(supplement.format).toBe('export-data-references-v1');
    expect(supplement.references.length).toBeGreaterThan(0);
    expect(json.length).toBeLessThan(
      JSON.stringify({ data: snapshot }).length / 2
    );
    // Rebuild using only the saved JSON, including raw cached fields that
    // the public note exporter intentionally removes.
    const restored = structuredClone(supplement.snapshot);
    for (const { snapshotPath, dataPath } of supplement.references) {
      const value = dataPath.reduce(
        (current: Record<string, unknown>, key: string) => current[key],
        data
      );
      const parent = snapshotPath
        .slice(0, -1)
        .reduce(
          (current: Record<string, unknown>, key: string) => current[key],
          restored
        );
      parent[snapshotPath.at(-1)] = value;
    }
    expect(restored).toEqual(raw);
    expect(snapshot.legacyIndexedDB).toEqual(raw);
    expect(snapshot.brewingNotes[0].coffeeBean).toEqual(cachedBean);
  });

  it('uses the normal backup format without querying uninitialized core repositories or duplicating source data', async () => {
    vi.clearAllMocks();
    const snapshot = {
      coffeeBeans: [{ id: 'bean-1', image: 'data:image/png;base64,AQID' }],
      brewingNotes: [
        {
          id: 'note-1',
          images: ['data:image/png;base64,BAUG'],
          coffeeBean: { id: 'bean-1', image: 'duplicate-image' },
        },
      ],
      customEquipments: [],
      grinders: [],
      brewGuideSettings: { roasterConfigs: [{ id: 'roaster-1' }] },
      customMethodsByEquipment: { v60: [{ id: 'method-1' }] },
    };
    const backup = JSON.parse(await DataManager.exportAllData({ snapshot }));
    expect(Object.keys(backup).sort()).toEqual([
      'appVersion',
      'data',
      'exportDate',
      'timeZone',
    ]);
    expect(backup.data.coffeeBeans).toEqual(snapshot.coffeeBeans);
    expect(backup.data.brewingNotes).toEqual([
      { id: 'note-1', images: ['data:image/png;base64,BAUG'] },
    ]);
    expect(backup.data.customMethodsByEquipment).toEqual(
      snapshot.customMethodsByEquipment
    );
    expect(backup.data.roasterConfigs).toEqual(
      snapshot.brewGuideSettings.roasterConfigs
    );
    expect(mocks.exportCoffeeBeansWithImages).not.toHaveBeenCalled();
    expect(mocks.exportBrewingNotesWithImages).not.toHaveBeenCalled();
    expect(snapshot.brewingNotes[0].coffeeBean).toBeDefined();
  });
});

describe('DataManager.importAllData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('round-trips settings locally and isolates connection and device settings during sync', async () => {
    const local = JSON.parse(await DataManager.exportAllData());
    expect(local.data.brewGuideSettings).toEqual(mocks.settings);
    const shared = JSON.parse(
      await DataManager.exportAllData({ excludeDeviceSettings: true })
    );
    expect(shared.data.brewGuideSettings).toEqual({});
    const incoming = {
      ...mocks.settings,
      s3Sync: { bucket: 'backup' },
      textZoomLevel: 90,
    };
    const backup = JSON.stringify({ data: { brewGuideSettings: incoming } });
    expect((await DataManager.importAllData(backup)).success).toBe(true);
    expect(mocks.importedSettings).toHaveBeenLastCalledWith(
      expect.objectContaining(incoming)
    );
    expect(
      (
        await DataManager.importAllData(backup, {
          preserveDeviceSettings: true,
        })
      ).success
    ).toBe(true);
    expect(mocks.importedSettings).toHaveBeenLastCalledWith(
      expect.objectContaining(mocks.settings)
    );
  });

  it.each(['json', 'file'])(
    'keeps the last duplicate id and ordered unique presets for %s',
    async mode => {
      const first = { id: 'a', name: 'first', timestamp: 1 };
      const last = { ...first, name: 'last' };
      const records = [first, last];
      const json = JSON.stringify({
        data: {
          coffeeBeans: records,
          brewingNotes: records,
          customEquipments: records,
          grinders: records,
          customMethodsByEquipment: { cup: records },
          customPresets: { origins: ['A', 1, 'B', 'A', ''] },
        },
      });
      const result = await DataManager.importAllData(
        mode === 'file' ? new Blob([json]) : json
      );
      expect(result.success).toBe(true);
      expect(mocks.importedPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          customEquipments: [last],
          grinders: [last],
          methods: [{ equipmentId: 'cup', methods: [last] }],
          settings: expect.objectContaining({
            customPresets: expect.objectContaining({ origins: ['A', 'B'] }),
          }),
        })
      );
      if (mode === 'json')
        expect(mocks.importedPlan).toHaveBeenCalledWith(
          expect.objectContaining({ coffeeBeans: [last], brewingNotes: [last] })
        );
      else
        expect(
          mocks.streamedRecord.mock.calls.map(([record]) => record)
        ).toEqual([
          { section: 'coffeeBeans', value: last },
          { section: 'brewingNotes', value: last },
        ]);
    }
  );

  it('applies the same id rule to legacy grinders and rejects missing ids', async () => {
    const restore = (grinders: unknown) =>
      DataManager.importAllData(
        JSON.stringify({ data: { brewGuideSettings: { grinders } } })
      );
    expect(
      (
        await restore([
          { id: 'g', name: 'old' },
          { id: 'g', name: 'new' },
        ])
      ).success
    ).toBe(true);
    expect(mocks.replaceGrinders).toHaveBeenCalledWith([
      { id: 'g', name: 'new' },
    ]);
    expect((await restore([{ name: 'missing id' }])).success).toBe(false);
  });

  it('imports notes and beans through explicit IndexedDB replacement flows', async () => {
    const result = await DataManager.importAllData(
      JSON.stringify({
        exportDate: '2026-07-04T00:00:00.000+08:00',
        data: {
          brewingNotes: [
            { id: 'note-1', timestamp: 1 },
            { id: 'note-null-rating', timestamp: 2, rating: null },
          ],
          coffeeBeans: [{ id: 'bean-1', timestamp: 1, name: 'Bean' }],
        },
      })
    );

    expect(result.success).toBe(true);
    expect(mocks.validateCoffeeBeans).toHaveBeenCalledWith([
      { id: 'bean-1', timestamp: 1, name: 'Bean' },
    ]);
    expect(mocks.validateBrewingNotes).toHaveBeenCalledWith([
      { id: 'note-1', timestamp: 1 },
      { id: 'note-null-rating', timestamp: 2, rating: null },
    ]);
    expect(mocks.storageSet).not.toHaveBeenCalledWith(
      'brewingNotes',
      expect.any(String)
    );
    expect(mocks.storageSet).not.toHaveBeenCalledWith(
      'coffeeBeans',
      expect.any(String)
    );
    expect(mocks.replaceBrewingNotesWithSplitImages).toHaveBeenCalledWith(
      [
        { id: 'note-1', timestamp: 1 },
        { id: 'note-null-rating', timestamp: 2, rating: null },
      ],
      { allowDestructiveReplace: true }
    );
    expect(mocks.replaceCoffeeBeansWithSplitImages).toHaveBeenCalledWith(
      [{ id: 'bean-1', timestamp: 1, name: 'Bean' }],
      { allowDestructiveReplace: true }
    );
  });

  it('preserves legacy null image fields in Web imports', async () => {
    const coffeeBeans = [
      {
        id: 'bean-1',
        timestamp: 1,
        name: 'Bean',
        image: null,
        backImage: null,
      },
    ];
    const result = await DataManager.importAllData(
      JSON.stringify({ data: { coffeeBeans } })
    );
    expect(result.success).toBe(true);
    expect(mocks.validateCoffeeBeans).toHaveBeenCalledWith(coffeeBeans);
    expect(mocks.replaceCoffeeBeansWithSplitImages).toHaveBeenCalledWith(
      coffeeBeans,
      { allowDestructiveReplace: true }
    );
  });

  it('preflights all image-bearing sections before replacing either table', async () => {
    mocks.validateBrewingNotes.mockRejectedValueOnce(
      new Error('invalid BrewingNote image source')
    );

    const result = await DataManager.importAllData(
      JSON.stringify({
        data: {
          coffeeBeans: [
            { id: 'bean-1', timestamp: 1, image: 'data:image/png;base64,AQ==' },
          ],
          brewingNotes: [{ id: 'note-1', timestamp: 1, image: 'blob:invalid' }],
        },
      })
    );

    expect(result.success).toBe(false);
    expect(mocks.replaceCoffeeBeansWithSplitImages).not.toHaveBeenCalled();
    expect(mocks.replaceBrewingNotesWithSplitImages).not.toHaveBeenCalled();
  });

  it('restores grinder records through the grinder repository', async () => {
    const grinders = [{ id: 'c40', name: 'C40', grindSizeHistory: [] }];

    const result = await DataManager.importAllData(
      JSON.stringify({ data: { grinders } })
    );

    expect(result.success).toBe(true);
    expect(mocks.replaceGrinders).toHaveBeenCalledWith(grinders);
  });
});

describe('DataManager.resetAllData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('clears legacy settings separately from appSettings', async () => {
    const result = await DataManager.resetAllData();

    expect(result.success).toBe(true);
    expect(mocks.clearLegacySettings).toHaveBeenCalledOnce();
    expect(mocks.clearAppSettings).toHaveBeenCalledOnce();
  });
});
