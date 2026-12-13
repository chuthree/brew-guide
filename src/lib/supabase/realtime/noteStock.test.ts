import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoffeeBean } from '@/types/app';
import type { BrewingNote } from '@/lib/core/config';
import { db } from '@/lib/core/db';
import { bindDexieRepositories } from '@/lib/data/dexieRuntime';
import { brewingNoteRepository } from '@/lib/data/adapters/dexie/brewingNoteRepository';
import { coffeeBeanRepository } from '@/lib/data/adapters/dexie/coffeeBeanRepository';
import { useBrewingNoteStore } from '@/lib/stores/brewingNoteStore';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import { RealtimeSyncService } from './RealtimeSyncService';
import { offlineQueue } from './offlineQueue';
import { LocalChangeListener } from './handlers/LocalChangeListener';
import { RemoteChangeHandler } from './handlers/RemoteChangeHandler';
import { refreshAllStores } from './handlers/StoreNotifier';
import { InitialSyncManager } from './InitialSyncManager';
import * as operations from '../syncOperations';

vi.mock('@/lib/app/dataIntegrity', () => ({
  clearExpectedCoreDataDeletion: vi.fn(),
  markExpectedCoreDataDeletionIfEmpty: vi.fn(),
}));

const bean: CoffeeBean = {
  id: 'a',
  name: 'A',
  timestamp: 1,
  capacity: '100',
  remaining: '87.125',
};
const note = (id: string, dose = 15): BrewingNote => ({
  id,
  beanId: bean.id,
  timestamp: 2,
  rating: 0,
  taste: {},
  notes: '',
  params: { coffee: dose + 'g' },
});
const store = useBrewingNoteStore.getState;
const remaining = () =>
  useCoffeeBeanStore.getState().getBeanById(bean.id)?.remaining;
const handler = new RemoteChangeHandler();

function row(data: CoffeeBean | BrewingNote, deletedAt?: number) {
  const time = 'updatedAt' in data ? data.updatedAt : undefined;
  return {
    id: data.id,
    data,
    updated_at: new Date(deletedAt ?? time ?? data.timestamp).toISOString(),
    deleted_at: deletedAt ? new Date(deletedAt).toISOString() : null,
  };
}

async function deliver(data: CoffeeBean | BrewingNote, deletedAt?: number) {
  const table = 'name' in data ? 'coffee_beans' : 'brewing_notes';
  expect(
    await handler.handleChange(table, {
      eventType: 'UPDATE',
      new: row(data, deletedAt),
    } as never)
  ).toBe(true);
}

describe('brewing note stock', () => {
  beforeEach(async () => {
    bindDexieRepositories();
    await db.open();
    await db.appSettings.put({
      id: 'main',
      data: { supabaseSync: { enabled: true } } as never,
    });
    await db.coffeeBeans.put(bean);
    useCoffeeBeanStore.getState().setBeans([bean]);
    store().setNotes([]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await db.delete();
  });

  it('does not enqueue the same transaction again through UI events', async () => {
    const service = RealtimeSyncService.getInstance();
    const enqueue = vi.spyOn(offlineQueue, 'enqueue');
    const listener = new LocalChangeListener();
    const pending: Promise<void>[] = [];
    vi.stubGlobal('window', new EventTarget());
    listener.start(
      (...args) => pending.push(service.syncLocalChange(...args)),
      vi.fn()
    );
    try {
      await store().saveNoteWithInventory(note('1'));
      await store().deleteNote('1');
      await Promise.all(pending);
      expect(pending.length).toBeGreaterThan(0);
      expect(enqueue).not.toHaveBeenCalled();
      expect(await db.pendingOperations.count()).toBe(2);
    } finally {
      listener.stop();
    }
  });

  it('applies queued memo edits to the committed dose', async () => {
    const original = await store().saveNoteWithInventory(note('1'));
    await Promise.all([
      store().saveNoteWithInventory(note('1', 30), {
        expectedRecord: original,
      }),
      store().updateNoteMemo('1', '柠'),
      store().updateNoteMemo('1', '柠檬'),
    ]);
    expect(await db.brewingNotes.get('1')).toMatchObject({
      notes: '柠檬',
      params: { coffee: '30g' },
    });
    expect(remaining()).toBe('57.125');
  });

  it.each([coffeeBeanRepository, brewingNoteRepository])(
    'discards a stale refresh overtaken by a local save (%#)',
    async repository => {
      const source: { list(): Promise<unknown[]> } = repository;
      const list = source.list;
      vi.spyOn(source, 'list').mockImplementationOnce(async () => {
        const snapshot = await list();
        await store().saveNoteWithInventory(note('1'));
        return snapshot;
      });
      await refreshAllStores();
      expect(store().notes).toHaveLength(1);
      expect(remaining()).toBe('72.125');
    }
  );

  it.each(['bean', 'note'])(
    'counts independent offline brews once with %s first, including echoes',
    async first => {
      await store().saveNoteWithInventory(note('local'));
      const local = (await db.coffeeBeans.get(bean.id))!;
      const peer = { ...local, timestamp: local.timestamp + 1 };
      const remote = note('remote');
      const queue = await db.pendingOperations.toArray();
      if (first === 'bean') await deliver(peer);
      await deliver(remote);
      await deliver(peer);
      await deliver(remote);
      expect(store().notes).toHaveLength(2);
      expect(remaining()).toBe('57.125');
      expect((await db.coffeeBeans.get(bean.id))?.remaining).toBe('57.125');
      await deliver(remote, 3);
      await deliver(remote, 3);
      expect(remaining()).toBe('72.125');
      expect(await db.pendingOperations.toArray()).toEqual(queue);
    }
  );

  it('counts the first remote note before a local brew and a late bean', async () => {
    await deliver(note('remote'));
    expect(remaining()).toBe('72.125');
    await store().saveNoteWithInventory(note('local'));
    await deliver({
      ...bean,
      timestamp: 3,
      remaining: '72.125',
      stockBaseGrams: 87.125,
    });
    expect(remaining()).toBe('57.125');
  });

  it('discards excess refunds after a manual refill', async () => {
    const first = await store().saveNoteWithInventory(note('first'));
    await useCoffeeBeanStore
      .getState()
      .updateBean(bean.id, { remaining: '100' });
    await deliver(first, first.updatedAt! + 1);
    expect(remaining()).toBe('100');
    await store().saveNoteWithInventory(note('next'));
    expect(remaining()).toBe('85');
  });

  it('accounts for both offline brews when refunding an overdrawn bag', async () => {
    await useCoffeeBeanStore
      .getState()
      .updateBean(bean.id, { remaining: '20' });
    await store().saveNoteWithInventory(note('local'));
    await deliver(note('remote'));
    expect(remaining()).toBe('0');
    await store().deleteNote('local');
    expect(remaining()).toBe('5');
  });

  it('uses actual doses when a stocktake follows independent offline brews', async () => {
    await useCoffeeBeanStore
      .getState()
      .updateBean(bean.id, { remaining: '20' });
    await store().saveNoteWithInventory(note('local'));
    await deliver(note('remote'));
    const current = (await db.coffeeBeans.get(bean.id))!;
    await deliver({
      ...current,
      timestamp: current.timestamp + 1,
      stockBaseGrams: 35,
      remaining: '20',
    });
    expect(remaining()).toBe('5');
  });

  it('keeps a manual correction while applying later remote use', async () => {
    await store().saveNoteWithInventory(note('1'));
    await useCoffeeBeanStore
      .getState()
      .updateBean(bean.id, { remaining: '60' });
    await deliver(note('remote', 20));
    expect(remaining()).toBe('40');
    await deliver(note('remote'), 3);
    expect(remaining()).toBe('60');
  });

  it('keeps stock on a new device while history arrives around a local brew', async () => {
    await deliver({
      ...bean,
      timestamp: 2,
      remaining: '55',
      stockBaseGrams: 100,
    });
    await store().saveNoteWithInventory(note('local'));
    for (const id of ['1', '2', '3']) {
      await deliver(note(id));
      expect(remaining()).toBe('40');
    }
  });

  it('rolls back both records if a remote stock write fails', async () => {
    await store().saveNoteWithInventory(note('local'));
    const fail = () => {
      throw new Error('Injected stock failure');
    };
    db.coffeeBeans.hook('updating', fail);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(
        await handler.handleChange('brewing_notes', {
          eventType: 'UPDATE',
          new: row(note('remote')),
        } as never)
      ).toBe(false);
      expect(await db.brewingNotes.get('remote')).toBeUndefined();
      expect((await db.coffeeBeans.get(bean.id))?.remaining).toBe('72.125');
    } finally {
      db.coffeeBeans.hook('updating').unsubscribe(fail);
    }
  });

  it('repairs an interrupted scan even if all notes have already downloaded', async () => {
    const local = await store().saveNoteWithInventory(note('local'));
    const remote = note('remote');
    await db.brewingNotes.put(remote);
    vi.spyOn(operations, 'fetchRemoteAllRecords').mockResolvedValue({
      success: true,
      data: [row(local), row(remote)],
      affectedCount: 2,
    });
    const scan = new InitialSyncManager({} as never);
    await scan['syncTable']('brewing_notes', 0);
    expect((await db.coffeeBeans.get(bean.id))?.remaining).toBe('57.125');
  });
});
