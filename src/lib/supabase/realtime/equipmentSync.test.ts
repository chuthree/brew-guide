import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/core/db';
import type { CustomEquipment, Method } from '@/lib/core/config';
import { bindDexieRepositories } from '@/lib/data/dexieRuntime';
import { useCustomEquipmentStore } from '@/lib/stores/customEquipmentStore';
import { defaultSettings } from '@/lib/settings/defaultSettings';
import { customMethodRepository } from '@/lib/data/adapters/dexie/customMethodRepository';
import {
  useCustomMethodStore,
  saveCustomMethod,
} from '@/lib/stores/customMethodStore';
import {
  equipmentUpload,
  methodsUpload,
  methodsForSync,
} from './catalogRecords';
import { InitialSyncManager } from './InitialSyncManager';
import * as operations from '../syncOperations';
import { RemoteChangeHandler } from './handlers/RemoteChangeHandler';

const equipment: CustomEquipment = {
  id: 'custom-1',
  isCustom: true,
  name: 'Old',
  animationType: 'custom',
  customShapeSvg: 'original',
  timestamp: 100,
};
function rename(original: CustomEquipment) {
  return useCustomEquipmentStore.getState().saveEquipment({
    kind: 'edit',
    original,
    draft: { ...original, name: 'New' },
  });
}
const method: Method = {
  id: 'first',
  name: 'First',
  timestamp: 50,
  params: {
    coffee: '12g',
    water: '180g',
    ratio: '1:15',
    grindSize: 'M',
    temp: '90',
    stages: [],
  },
};
const sibling = { ...method, id: 'second', name: 'Second' };
const methods = { equipmentId: equipment.id, methods: [method, sibling] };
const row = (data: unknown, time: number) => ({
  id: equipment.id,
  data,
  updated_at: new Date(time).toISOString(),
  deleted_at: null,
});

const handler = new RemoteChangeHandler();
function deliver(data: CustomEquipment, time: number) {
  return handler.handleChange('custom_equipments', {
    eventType: 'UPDATE',
    new: {
      id: data.id,
      data,
      updated_at: new Date(time).toISOString(),
      deleted_at: null,
    },
  } as never);
}

describe('Supabase equipment edits', () => {
  beforeEach(async () => {
    bindDexieRepositories();
    await db.open();
    await db.appSettings.put({
      id: 'main',
      data: {
        ...defaultSettings,
        activeSyncType: 'supabase',
        supabaseSync: { enabled: true, url: '', anonKey: '' },
      },
    });
    await db.customEquipments.put(equipment);
    await db.customMethods.put(methods);
    useCustomMethodStore.setState({
      methodsByEquipment: { [equipment.id]: methods.methods },
    });
    useCustomEquipmentStore.getState().setEquipments([equipment]);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.delete();
  });

  it('retains a rename when a previous Supabase row is replayed after local save', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(200);
    await deliver(equipment, 300);
    expect(useCustomEquipmentStore.getState().equipments[0].timestamp).toBe(
      300
    );
    await rename(useCustomEquipmentStore.getState().equipments[0]);
    await deliver(equipment, 300);
    expect(await db.customEquipments.get(equipment.id)).toMatchObject({
      name: 'New',
      timestamp: 301,
    });
    expect(await db.customMethods.get(equipment.id)).toEqual(methods);
    expect(await db.pendingOperations.toArray()).toMatchObject([
      {
        table: 'custom_equipments',
        type: 'upsert',
        recordId: equipment.id,
        timestamp: 301,
      },
    ]);
  });

  it('does not erase a remote drawing with the draft open before a rename', async () => {
    await deliver(
      { ...equipment, customShapeSvg: 'changed', timestamp: 300 },
      300
    );
    await expect(rename(equipment)).rejects.toThrow('器具已被更新或删除');
    expect((await db.customEquipments.get(equipment.id))?.customShapeSvg).toBe(
      'changed'
    );
  });

  it('never treats omitted optional fields as a command to clear the drawing', async () => {
    const saved = await useCustomEquipmentStore.getState().saveEquipment({
      kind: 'edit',
      original: equipment,
      draft: { name: 'New', animationType: 'custom' },
    });
    expect(saved.customShapeSvg).toBe(equipment.customShapeSvg);
    expect(await db.customMethods.get(equipment.id)).toEqual(methods);
  });

  it('edits the same id even if the store was emptied during refresh', async () => {
    useCustomEquipmentStore.getState().setEquipments([]);
    await rename(equipment);
    expect(
      (await db.customEquipments.toArray()).map(e => [e.id, e.name])
    ).toEqual([[equipment.id, 'New']]);
  });

  it('uses the persisted versions for delayed uploads, including an empty list', () => {
    vi.spyOn(Date, 'now').mockReturnValue(99999);
    const upload = equipmentUpload({
      ...equipment,
      updatedAt: 88888,
    } as CustomEquipment);
    expect(upload.updated_at).toEqual(new Date(100).toISOString());
    expect(upload.data).toEqual(equipment);
    expect(
      methodsUpload(
        methodsForSync({
          equipmentId: equipment.id,
          timestamp: 301,
          methods: [],
        })
      )
    ).toEqual({
      id: equipment.id,
      data: { equipmentId: equipment.id, methods: [] },
      updated_at: new Date(301).toISOString(),
    });
  });

  it('ignores unversioned physical deletes and keeps methods newer than an equipment tombstone', async () => {
    await handler.handleChange('custom_equipments', {
      eventType: 'DELETE',
      old: { id: equipment.id },
    } as never);
    expect(await db.customEquipments.get(equipment.id)).toEqual(equipment);
    await db.customMethods.put({ ...methods, timestamp: 500 });
    await handler.handleChange('custom_equipments', {
      eventType: 'UPDATE',
      new: { ...row(equipment, 400), deleted_at: new Date(400).toISOString() },
    } as never);
    expect(await db.customEquipments.get(equipment.id)).toBeUndefined();
    expect(await db.customMethods.get(equipment.id)).toEqual({
      ...methods,
      timestamp: 500,
    });
  });

  it('refuses a stale edit after deletion without recreating a detached copy', async () => {
    await handler.handleChange('custom_equipments', {
      eventType: 'UPDATE',
      new: {
        ...row(equipment, 350),
        deleted_at: new Date(350).toISOString(),
      },
    } as never);
    await expect(rename(equipment)).rejects.toThrow('器具已被更新或删除');
    expect(await db.customEquipments.count()).toBe(0);
    expect(await db.pendingOperations.count()).toBe(0);
  });

  it('imports a distinct equipment and never uses a file ID to overwrite methods', async () => {
    const draft = { ...equipment, name: 'Copy', isHidden: true };
    const copy = await useCustomEquipmentStore.getState().saveEquipment({
      kind: 'create',
      draft,
      methods: [sibling],
    });
    expect(copy.id).not.toBe(equipment.id);
    expect(draft.id).toBe(equipment.id);
    expect(copy).not.toHaveProperty('isHidden');
    expect(await db.customEquipments.get(equipment.id)).toEqual(equipment);
    expect(await db.customMethods.get(equipment.id)).toEqual(methods);
    expect((await db.customMethods.get(copy.id))?.methods).toEqual([sibling]);
    expect(
      (await db.pendingOperations.toArray())
        .map(op => [op.recordId, op.table])
        .sort()
    ).toEqual([
      [copy.id, 'custom_equipments'],
      [copy.id, 'custom_methods'],
    ]);
  });

  it('rolls back both tables and sync intents when an import fails mid-transaction', async () => {
    vi.spyOn(customMethodRepository, 'save').mockRejectedValueOnce(
      new Error('disk full')
    );
    await expect(
      useCustomEquipmentStore.getState().saveEquipment({
        kind: 'create',
        draft: { ...equipment, name: 'Copy' },
        methods: [method],
      })
    ).rejects.toThrow('disk full');
    expect(await db.customEquipments.toArray()).toEqual([equipment]);
    expect(await db.customMethods.toArray()).toEqual([methods]);
    expect(await db.pendingOperations.count()).toBe(0);
    expect(useCustomEquipmentStore.getState().equipments).toEqual([equipment]);
  });

  it('validates linked methods at commit time without rewriting them on a type change', async () => {
    const linked = {
      ...method,
      params: {
        ...method.params,
        stages: [{ label: 'Pour', detail: '', pourType: 'center' as const }],
      },
    };
    const persisted = { ...equipment, animationType: 'v60' as const };
    await db.customEquipments.put(persisted);
    await db.customMethods.put({
      equipmentId: equipment.id,
      methods: [linked],
    });
    await expect(
      useCustomEquipmentStore.getState().saveEquipment({
        kind: 'edit',
        original: persisted,
        draft: equipment,
      })
    ).rejects.toThrow('不支持的注水方式');
    expect(await db.customEquipments.get(equipment.id)).toEqual(persisted);
    expect((await db.customMethods.get(equipment.id))?.methods).toEqual([
      linked,
    ]);
    expect(await db.pendingOperations.count()).toBe(0);
  });

  it('rejects mismatched equipment identities and missing method data without clearing valid rows', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [table, data] of [
      ['custom_equipments', { ...equipment, id: 'other' }],
      ['custom_methods', { equipmentId: equipment.id }],
      [
        'custom_methods',
        { equipmentId: equipment.id, methods: [{ name: 'Broken' }] },
      ],
      ['custom_methods', { equipmentId: 'other', methods: [] }],
    ] as const) {
      expect(
        await handler.handleChange(table, {
          eventType: 'UPDATE',
          new: row(data, 300),
        } as never)
      ).toBe(false);
    }
    expect(await db.customEquipments.toArray()).toEqual([equipment]);
    expect(await db.customMethods.toArray()).toEqual([methods]);
  });

  it('keeps the detail version if the row changes between the index scan and the download', async () => {
    const scan = new InitialSyncManager({} as never);
    vi.spyOn(operations, 'fetchRemoteAllRecords').mockResolvedValue({
      success: true,
      data: [row(null, 200)],
      affectedCount: 1,
    });
    vi.spyOn(operations, 'fetchRemoteRecordsByIds').mockResolvedValue({
      success: true,
      data: [row({ ...equipment, name: 'Latest' }, 400)],
      affectedCount: 1,
    });
    await scan['syncTable']('custom_equipments', 0);
    await deliver(equipment, 300);
    expect(await db.customEquipments.get(equipment.id)).toMatchObject({
      name: 'Latest',
      timestamp: 400,
    });
  });

  it('keeps reordered methods and deletions across a scan and delayed realtime echoes', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(200);
    const scan = new InitialSyncManager({} as never);
    vi.spyOn(operations, 'fetchRemoteAllRecords').mockResolvedValue({
      success: true,
      data: [row(methods, 500)],
      affectedCount: 1,
    });
    await scan['syncTableMethods'](0);
    const store = useCustomMethodStore.getState();
    await store.reorderMethods(equipment.id, [sibling, method]);
    const replay = () =>
      handler.handleChange('custom_methods', {
        eventType: 'UPDATE',
        new: row(methods, 500),
      } as never);
    await replay();
    expect(await db.customMethods.get(equipment.id)).toEqual({
      ...methods,
      methods: [sibling, method],
      timestamp: 501,
    });
    await store.deleteMethod(equipment.id, method.id!);
    await replay();
    expect(await db.customMethods.get(equipment.id)).toEqual({
      ...methods,
      methods: [sibling],
      timestamp: 502,
    });
    expect(await db.pendingOperations.toArray()).toMatchObject([
      { table: 'custom_methods', timestamp: 502 },
    ]);
  });

  it('retains the collection clock after removing the last method and adding another offline', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(200);
    const previous = { equipmentId: equipment.id, methods: [method] };
    await db.customMethods.put({ ...previous, timestamp: 500 });
    const store = useCustomMethodStore.getState();
    await store.deleteMethod(equipment.id, method.id!);
    const replay = () =>
      handler.handleChange('custom_methods', {
        eventType: 'UPDATE',
        new: row(previous, 500),
      } as never);
    await replay();
    expect(await db.customMethods.get(equipment.id)).toEqual({
      equipmentId: equipment.id,
      methods: [],
      timestamp: 501,
    });
    const added = await store.addMethod(equipment.id, sibling);
    await replay();
    expect(await db.customMethods.get(equipment.id)).toEqual({
      equipmentId: equipment.id,
      methods: [added],
      timestamp: 502,
    });
    expect(await db.pendingOperations.toArray()).toMatchObject([
      { table: 'custom_methods', type: 'upsert', timestamp: 502 },
    ]);
  });

  it('adds an imported method without replacing an existing method of the same ID', async () => {
    useCustomMethodStore.setState({ methodsByEquipment: {} });
    const added = await saveCustomMethod(equipment.id, {
      ...method,
      name: 'Imported',
    });
    expect(added.id).not.toBe(method.id);
    expect((await db.customMethods.get(equipment.id))?.methods).toEqual([
      method,
      sibling,
      added,
    ]);
  });
});
