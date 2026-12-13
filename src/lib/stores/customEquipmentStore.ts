import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type { CustomEquipment } from '@/lib/core/config';
import type { EquipmentSave } from '@/lib/equipment/catalog';
import {
  catalogPersistence,
  customEquipmentRepository,
} from '@/lib/data/repositories';
import {
  coordinateStoreActions,
  callStoreActionInMutation,
} from '@/lib/data/storeMutationBoundary';
import { publishMethods, prepareImportedMethods } from './customMethodStore';

interface CustomEquipmentStore {
  equipments: CustomEquipment[];
  isLoading: boolean;
  initialized: boolean;
  error: string | null;
  loadEquipments: () => Promise<void>;
  saveEquipment: (command: EquipmentSave) => Promise<CustomEquipment>;
  deleteEquipment: (id: string) => Promise<boolean>;
  setEquipments: (equipments: CustomEquipment[]) => void;
  upsertEquipment: (equipment: CustomEquipment) => Promise<void>;
  getEquipmentById: (id: string) => CustomEquipment | undefined;
  refreshEquipments: () => Promise<void>;
}

export const useCustomEquipmentStore = create<CustomEquipmentStore>()(
  subscribeWithSelector((set, get) => {
    const publish = (equipment: CustomEquipment) =>
      set(state => ({
        equipments: state.equipments.some(item => item.id === equipment.id)
          ? state.equipments.map(item =>
              item.id === equipment.id ? equipment : item
            )
          : [...state.equipments, equipment],
      }));

    const load = async () => {
      set({ isLoading: true, error: null });
      try {
        const equipments = await customEquipmentRepository.list();
        set({ equipments, isLoading: false, initialized: true });
      } catch (error) {
        set({
          error: '加载自定义器具失败',
          isLoading: false,
          initialized: false,
        });
        throw error;
      }
    };

    return coordinateStoreActions<CustomEquipmentStore>(
      {
        equipments: [],
        isLoading: false,
        initialized: false,
        error: null,
        loadEquipments: load,
        refreshEquipments: load,

        async saveEquipment(command) {
          const { equipment, imported, queued } =
            await catalogPersistence.saveEquipment(
              command.kind === 'create' && command.methods
                ? {
                    ...command,
                    methods: prepareImportedMethods(command.methods),
                  }
                : command
            );
          publish(equipment);
          if (imported?.length)
            publishMethods(equipment.id, imported, 'set', queued);
          dispatchEquipmentChanged(
            command.kind === 'create' ? 'create' : 'update',
            equipment,
            queued
          );
          return equipment;
        },

        async deleteEquipment(id) {
          try {
            const { queued } = await catalogPersistence.deleteEquipment(id);
            set(state => ({
              equipments: state.equipments.filter(item => item.id !== id),
            }));
            publishMethods(id, [], 'delete', queued);
            dispatchEquipmentChanged('delete', { id }, queued);
            return true;
          } catch (error) {
            console.error(
              '[CustomEquipmentStore] deleteEquipment failed:',
              error
            );
            return false;
          }
        },

        setEquipments: equipments => set({ equipments, initialized: true }),
        // Bulk restore already owns the record identity and version.
        async upsertEquipment(equipment) {
          await customEquipmentRepository.save(equipment);
          publish(equipment);
        },
        getEquipmentById: id => get().equipments.find(item => item.id === id),
      },
      [
        'loadEquipments',
        'saveEquipment',
        'deleteEquipment',
        'upsertEquipment',
        'refreshEquipments',
      ]
    );
  })
);

function dispatchEquipmentChanged(
  action: 'create' | 'update' | 'delete',
  equipment: CustomEquipment | { id: string },
  queued: boolean
) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('customEquipmentDataChanged', {
        detail: { action, equipmentId: equipment.id, equipment, queued },
      })
    );
  }
}

export const getCustomEquipmentStore = () => useCustomEquipmentStore.getState();

export function isEquipmentNameAvailable(
  name: string,
  currentId?: string
): boolean {
  return !getCustomEquipmentStore().equipments.some(
    item => item.name.trim() === name.trim() && item.id !== currentId
  );
}

export const { loadCustomEquipments } = coordinateStoreActions(
  {
    async loadCustomEquipments() {
      const store = getCustomEquipmentStore();
      if (!store.initialized)
        await callStoreActionInMutation(store.loadEquipments);
      return getCustomEquipmentStore().equipments;
    },
  },
  ['loadCustomEquipments']
);
