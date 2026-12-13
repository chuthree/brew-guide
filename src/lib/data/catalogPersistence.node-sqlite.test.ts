import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '@/lib/settings/defaultSettings';
import { createSqliteRuntimeRepositories } from './sqlite/runtimeRepositories';
import {
  createNodeSqliteTestDatabase,
  supportsNodeSqlite,
  type NodeSqliteTestDatabase,
} from './sqlite/repositories/testing/nodeSqliteTestDriver';
import type { DataRepositories } from './repositories';

describe.runIf(supportsNodeSqlite())('SQLite catalog transactions', () => {
  let database: NodeSqliteTestDatabase;
  let repo: DataRepositories;
  beforeEach(async () => {
    database = await createNodeSqliteTestDatabase();
    repo = createSqliteRuntimeRepositories(database.driver, {
      read: vi.fn(),
      write: vi.fn(),
      delete: vi.fn(),
      exists: vi.fn(),
      listObjectKeys: vi.fn(),
    });
    await repo.appSettingsRepository.save({
      ...defaultSettings,
      activeSyncType: 'supabase',
      supabaseSync: { enabled: true, url: '', anonKey: '' },
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await database.close();
  });
  const method = {
    id: 'one',
    name: 'One',
    params: {
      coffee: '12g',
      water: '180g',
      ratio: '1:15',
      grindSize: 'M',
      temp: '90',
      stages: [],
    },
  };
  const create = () =>
    repo.catalogPersistence.saveEquipment({
      kind: 'create',
      draft: {
        name: 'Original',
        animationType: 'custom',
        customShapeSvg: '<svg />',
      },
      methods: [method],
    });
  it('keeps identity and a monotonic version when edits occur within the same millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(500);
    const { equipment } = await create();
    const { id } = equipment;
    const edit = () =>
      repo.catalogPersistence.saveEquipment({
        kind: 'edit',
        original: equipment,
        draft: { ...equipment, name: 'New' },
      });
    await edit();
    await expect(edit()).rejects.toThrow('器具已被更新或删除');
    expect(await repo.customEquipmentRepository.list()).toEqual([
      { ...equipment, name: 'New', timestamp: 501 },
    ]);
    expect(await repo.customMethodRepository.get(id)).toEqual({
      equipmentId: id,
      methods: [method],
      timestamp: 500,
    });
    await repo.catalogPersistence.deleteEquipment(id);
    expect(await repo.customEquipmentRepository.count()).toBe(0);
    expect(await repo.customMethodRepository.count()).toBe(0);
    expect(await repo.offlineQueueRepository.listOrdered()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: 'custom_methods',
          recordId: id,
          type: 'delete',
          timestamp: 502,
        }),
        expect.objectContaining({
          table: 'custom_equipments',
          recordId: id,
          type: 'delete',
          timestamp: 502,
        }),
      ])
    );
  });
  it('rolls back equipment, methods and queue when the second sync intent fails', async () => {
    // Both intents have one owner. Deliberately make the second insert fail.
    await database.driver.execute(
      'CREATE UNIQUE INDEX reject_second ON pending_operations (record_id)'
    );
    await expect(create()).rejects.toThrow(/UNIQUE constraint failed/);
    expect(await repo.customEquipmentRepository.count()).toBe(0);
    expect(await repo.customMethodRepository.count()).toBe(0);
    expect(await repo.offlineQueueRepository.count()).toBe(0);
  });
});
