import {
  coordinateStoreActions,
  registerCoordinatedAction,
} from '@/lib/data/storeMutationBoundary';
/**
 * 冲煮笔记 Store
 *
 * 架构：Store ↔ IndexedDB ↔ Supabase
 */

import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { BrewingNote } from '@/lib/core/config';
import {
  brewingNoteImageRepository,
  brewingNotePersistence,
  brewingNoteRepository,
} from '@/lib/data/repositories';
import { nanoid } from 'nanoid';
import { normalizeBrewingNote } from '@/lib/notes/cleanup';
import {
  normalizeBrewingNoteParams,
  normalizeBrewingNoteSelection,
} from '@/lib/notes/noteDisplay';
import { recordCrashCheckpoint } from '@/lib/app/crashDiagnostics';
import {
  clearExpectedCoreDataDeletion,
  markExpectedCoreDataDeletionIfEmpty,
} from '@/lib/app/dataIntegrity';
import { stripBrewingNoteImages } from '@/lib/notes/imageRecords';
import { withDataMutation } from '@/lib/data/mutationCoordinator';
import { getCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import type {
  BrewingNoteInventoryChanges,
  BrewingNoteSaveOptions,
} from '@/lib/notes/inventory';

function publishInventoryChanges(changes: BrewingNoteInventoryChanges) {
  if (!changes.beans.length) return;
  const store = getCoffeeBeanStore();
  const updatedIds = new Set(changes.beans.map(bean => bean.id));
  store.setBeans(
    [...store.beans.filter(bean => !updatedIds.has(bean.id)), ...changes.beans],
    store.initialized
  );
  if (typeof window !== 'undefined') {
    for (const bean of changes.beans)
      window.dispatchEvent(
        new CustomEvent('coffeeBeanDataChanged', {
          detail: {
            action: 'update',
            beanId: bean.id,
            bean,
            queued: changes.queued,
          },
        })
      );
  }
}

interface BrewingNoteStore {
  notes: BrewingNote[];
  isLoading: boolean;
  error: string | null;
  initialized: boolean;

  loadNotes: () => Promise<void>;
  addNote: (
    note: BrewingNote | Omit<BrewingNote, 'id'>
  ) => Promise<BrewingNote>;
  /** Normalize and atomically save the note, stock and sync queue before publishing. */
  saveNoteWithInventory: (
    note: BrewingNote,
    options?: BrewingNoteSaveOptions
  ) => Promise<BrewingNote>;
  updateNoteMemo: (id: string, notes: string) => Promise<void>;
  deleteNote: (id: string) => Promise<boolean>;

  setNotes: (notes: BrewingNote[], initialized?: boolean) => void;
  upsertNote: (note: BrewingNote) => Promise<void>;
  removeNote: (id: string) => Promise<void>;

  getNoteById: (id: string) => BrewingNote | undefined;
  refreshNotes: () => Promise<void>;
}

let noteRefreshVersion = 0;
let noteLoadPromise: Promise<void> | null = null;

export const useBrewingNoteStore = create<BrewingNoteStore>()(
  subscribeWithSelector((set, get) => {
    const deleteNoteInMutation = async (
      id: string,
      expectedRecord: BrewingNote | undefined
    ) => {
      try {
        const note = await brewingNoteRepository.get(id);
        if (!note) return true;
        if (note?.source === 'roasting') {
          const { saveRoastingBatchInMutation } =
            await import('@/lib/managers/roastingBatchManager');
          await saveRoastingBatchInMutation({
            noteId: id,
            beanId: note.changeRecord?.roastingRecord?.roastedBeanId ?? '',
            now: Date.now(),
            expectedUpdatedAt:
              expectedRecord?.updatedAt ??
              expectedRecord?.timestamp ??
              note.updatedAt ??
              note.timestamp,
          });
          return true;
        }
        const changes = await brewingNotePersistence.deleteWithInventory(id, {
          expectedRecord,
        });
        set(state => ({ notes: state.notes.filter(n => n.id !== id) }));
        publishInventoryChanges(changes);
        await markExpectedCoreDataDeletionIfEmpty();

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('brewingNoteDataChanged', {
              detail: { action: 'delete', noteId: id, queued: changes.queued },
            })
          );
        }
        return true;
      } catch {
        return false;
      }
    };
    return coordinateStoreActions<BrewingNoteStore>(
      {
        notes: [],
        isLoading: false,
        error: null,
        initialized: false,

        loadNotes: () => {
          if (noteLoadPromise) return noteLoadPromise;
          noteLoadPromise = Promise.resolve().then(async () => {
            set({ isLoading: true, error: null });
            try {
              while (true) {
                const previousNotes = get().notes;
                const refreshVersion = noteRefreshVersion;
                const notes = await brewingNoteRepository.list();
                // A write or explicit refresh can finish while this read is pending.
                // Read again rather than publishing an older snapshot over it.
                if (
                  previousNotes !== get().notes ||
                  refreshVersion !== noteRefreshVersion
                ) {
                  continue;
                }
                recordCrashCheckpoint('brewing-notes:loaded', {
                  noteCount: notes.length,
                });
                set({
                  notes: notes.map(note =>
                    stripBrewingNoteImages(normalizeBrewingNote(note).note)
                  ),
                  isLoading: false,
                  initialized: true,
                });
                return;
              }
            } catch (error) {
              set({
                error: '加载笔记失败',
                isLoading: false,
                initialized: false,
              });
              throw error;
            } finally {
              noteLoadPromise = null;
            }
          });
          return noteLoadPromise;
        },

        addNote: async noteData => {
          const inputNote = noteData as BrewingNote;
          const now = Date.now();
          const timestamp = inputNote.timestamp || now;
          const newNote = normalizeBrewingNote({
            ...noteData,
            id: inputNote.id || nanoid(),
            timestamp,
            updatedAt: inputNote.updatedAt || timestamp, // 创建时也设置 updatedAt，与 timestamp 相同
          } as BrewingNote).note;

          const noteForStore =
            await brewingNotePersistence.saveWithImages(newNote);
          await clearExpectedCoreDataDeletion();
          set(state => ({
            notes: [
              noteForStore,
              ...state.notes.filter(note => note.id !== noteForStore.id),
            ],
          }));

          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('brewingNoteDataChanged', {
                detail: { action: 'create', noteId: newNote.id, note: newNote },
              })
            );
          }
          return newNote;
        },

        saveNoteWithInventory: async (note, options) => {
          const changes = await brewingNotePersistence.saveWithInventory(
            normalizeBrewingNote({
              ...note,
              ...normalizeBrewingNoteSelection(note),
              params: normalizeBrewingNoteParams(note.params),
              totalTime:
                typeof note.totalTime === 'number' && note.totalTime > 0
                  ? note.totalTime
                  : undefined,
            }).note,
            options
          );
          const savedNote = changes.note!;
          set(state => ({
            notes: [
              savedNote,
              ...state.notes.filter(current => current.id !== savedNote.id),
            ],
          }));
          publishInventoryChanges(changes);
          const eventNote =
            await brewingNoteImageRepository.mergeNote(savedNote);
          await clearExpectedCoreDataDeletion();
          if (typeof window !== 'undefined' && !changes.unchanged) {
            window.dispatchEvent(
              new CustomEvent('brewingNoteDataChanged', {
                detail: {
                  action: changes.created ? 'create' : 'update',
                  noteId: savedNote.id,
                  note: eventNote,
                  queued: changes.queued,
                },
              })
            );
          }
          return eventNote;
        },

        updateNoteMemo: async (id, notes) => {
          // Read after earlier edits commit. A keystroke owns only the memo.
          const current = await brewingNoteRepository.get(id);
          if (!current || current.notes === notes) return;

          const saved = await brewingNotePersistence.saveWithImages(
            {
              ...current,
              notes,
              updatedAt: Math.max(
                Date.now(),
                (current.updatedAt ?? current.timestamp) + 1
              ),
            },
            { expectedRecord: current }
          );
          set(state => ({
            notes: state.notes.map(note => (note.id === id ? saved : note)),
          }));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('brewingNoteDataChanged', {
                detail: { action: 'update', noteId: id, note: saved },
              })
            );
          }
        },

        deleteNote: registerCoordinatedAction(
          (id: string) => {
            const snapshot = get().notes.find(record => record.id === id);
            return withDataMutation(() => deleteNoteInMutation(id, snapshot));
          },
          (id: string) =>
            deleteNoteInMutation(
              id,
              get().notes.find(record => record.id === id)
            )
        ),

        setNotes: (notes, initialized = true) =>
          set({
            notes: notes.map(note =>
              stripBrewingNoteImages(normalizeBrewingNote(note).note)
            ),
            initialized,
          }),

        upsertNote: async note => {
          const cleanNote = normalizeBrewingNote(note).note;
          const noteForStore =
            await brewingNotePersistence.saveWithImages(cleanNote);
          await clearExpectedCoreDataDeletion();
          set(state => {
            const exists = state.notes.some(n => n.id === noteForStore.id);
            return exists
              ? {
                  notes: state.notes.map(n =>
                    n.id === noteForStore.id ? noteForStore : n
                  ),
                }
              : { notes: [noteForStore, ...state.notes] };
          });
        },

        removeNote: async id => {
          await brewingNotePersistence.deleteWithImages(id);
          await markExpectedCoreDataDeletionIfEmpty();
          set(state => ({ notes: state.notes.filter(n => n.id !== id) }));
        },

        getNoteById: id => get().notes.find(n => n.id === id),

        refreshNotes: async () => {
          noteRefreshVersion += 1;
          set({ initialized: false });
          await get().loadNotes();
        },
      },
      [
        'addNote',
        'saveNoteWithInventory',
        'updateNoteMemo',
        'upsertNote',
        'removeNote',
      ]
    );
  })
);

export const getBrewingNoteStore = () => useBrewingNoteStore.getState();
