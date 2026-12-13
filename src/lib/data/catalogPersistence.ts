import { nanoid } from 'nanoid';
import type { CustomEquipment, Method } from '@/lib/core/config';
import { equipmentList } from '@/lib/core/config';
import {
  equipmentDraft,
  isPresetId,
  methodVersion,
  newEquipmentId,
  nextVersion,
  type EquipmentSave,
} from '@/lib/equipment/catalog';
import { isPourTypeAvailable } from '@/lib/utils/equipmentUtils';
import type { PendingOperation } from '@/lib/supabase/realtime/types';
import type {
  CustomEquipmentRepository,
  CustomMethodRepository,
} from './contracts';
import type { AppSettings } from './models';
import { RecordConflictError, stableSnapshot } from './recordConflict';

export interface CatalogTransaction {
  equipment: CustomEquipmentRepository;
  methods: CustomMethodRepository;
  settings: AppSettings | undefined;
  replacePending(operation: PendingOperation): Promise<void>;
}

type Transaction = <T>(
  work: (tx: CatalogTransaction) => Promise<T>
) => Promise<T>;

async function queue(
  tx: CatalogTransaction,
  table: 'custom_equipments' | 'custom_methods',
  recordId: string,
  type: PendingOperation['type'],
  timestamp: number
) {
  const { settings } = tx;
  if (
    !settings?.supabaseSync?.enabled ||
    (settings.activeSyncType && settings.activeSyncType !== 'supabase')
  )
    return false;

  await tx.replacePending({
    id: nanoid(),
    table,
    recordId,
    type,
    timestamp,
    retryCount: 0,
  });
  return true;
}

function validateMethods(equipment: CustomEquipment, methods: Method[]) {
  const incompatible = methods.find(method =>
    method.params.stages.some(
      stage =>
        (stage.pourType && !isPourTypeAvailable(equipment, stage.pourType)) ||
        (stage.valveStatus !== undefined && !equipment.hasValve)
    )
  );
  if (incompatible) {
    throw new RecordConflictError(
      `方案「${incompatible.name}」使用了当前器具不支持的注水方式或阀门。请先调整方案，再修改器具。`
    );
  }
}

export function createCatalogPersistence(transaction: Transaction) {
  return {
    saveEquipment(command: EquipmentSave) {
      return transaction(async tx => {
        const draft = equipmentDraft(
          command.kind === 'edit'
            ? { ...command.original, ...command.draft }
            : command.draft
        );
        const id =
          command.kind === 'edit'
            ? command.original.id
            : newEquipmentId(draft.animationType);
        const all = await tx.equipment.list();
        const current = all.find(item => item.id === id);
        if (
          isPresetId(id) ||
          (command.kind === 'edit'
            ? !current ||
              stableSnapshot(current) !== stableSnapshot(command.original)
            : current !== undefined)
        ) {
          throw new RecordConflictError(
            '器具已被更新或删除，请重新打开后再保存。'
          );
        }

        const name = draft.name.trim();
        if (!name) throw new RecordConflictError('请输入器具名称');
        if (
          all.some(item => item.id !== id && item.name.trim() === name) ||
          equipmentList.some(
            item =>
              (tx.settings?.equipmentNameOverrides?.[item.id]?.trim() ||
                item.name) === name
          )
        ) {
          throw new RecordConflictError('器具名称已存在');
        }

        const timestamp = nextVersion(current?.timestamp);
        const equipment: CustomEquipment = {
          ...current,
          ...draft,
          name,
          id,
          isCustom: true,
          timestamp,
        };
        const existing = await tx.methods.get(id);
        if (command.kind === 'create' && existing)
          throw new RecordConflictError();
        const imported =
          command.kind === 'create' ? command.methods : undefined;
        if (
          !current ||
          current.animationType !== equipment.animationType ||
          current.hasValve !== equipment.hasValve ||
          stableSnapshot(current.customPourAnimations) !==
            stableSnapshot(equipment.customPourAnimations)
        ) {
          validateMethods(equipment, imported ?? existing?.methods ?? []);
        }

        await tx.equipment.save(equipment);
        const queued = await queue(
          tx,
          'custom_equipments',
          id,
          'upsert',
          timestamp
        );
        if (imported?.length) {
          await tx.methods.save({
            equipmentId: id,
            methods: imported,
            timestamp,
          });
          await queue(tx, 'custom_methods', id, 'upsert', timestamp);
        }
        return { equipment, imported, queued };
      });
    },

    deleteEquipment(id: string) {
      return transaction(async tx => {
        const current = await tx.equipment.get(id);
        if (!current || isPresetId(id)) throw new RecordConflictError();
        const methods = await tx.methods.get(id);
        const timestamp = nextVersion(
          Math.max(current.timestamp ?? 0, methodVersion(methods))
        );
        await tx.methods.delete(id);
        await tx.equipment.delete(id);
        await queue(tx, 'custom_methods', id, 'delete', timestamp);
        const queued = await queue(
          tx,
          'custom_equipments',
          id,
          'delete',
          timestamp
        );
        return { queued };
      });
    },

    changeMethods(
      equipmentId: string,
      change: (current: Method[]) => Method[]
    ) {
      return transaction(async tx => {
        const current = await tx.methods.get(equipmentId);
        const methods = change(current?.methods ?? []);
        const timestamp = nextVersion(methodVersion(current));
        // An empty list is still a versioned collection. Only removing its
        // equipment deletes the row and sends a tombstone.
        await tx.methods.save({ ...current, equipmentId, methods, timestamp });
        const queued = await queue(
          tx,
          'custom_methods',
          equipmentId,
          'upsert',
          timestamp
        );
        return { methods, queued };
      });
    },
  };
}
