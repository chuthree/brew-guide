import { nanoid } from 'nanoid';
import {
  equipmentList,
  type CustomEquipment,
  type Method,
} from '@/lib/core/config';
import type { CustomMethodRecord } from '@/lib/data/contracts';

export type EquipmentDraft = Omit<
  CustomEquipment,
  'id' | 'timestamp' | 'isCustom'
>;

export type EquipmentEditor =
  | { kind: 'create' }
  | { kind: 'import'; draft: EquipmentDraft; methods?: Method[] }
  | { kind: 'edit'; original: CustomEquipment };

export type EquipmentSave =
  | { kind: 'create'; draft: EquipmentDraft; methods?: Method[] }
  | { kind: 'edit'; original: CustomEquipment; draft: EquipmentDraft };

// Neither imported identities nor UI-only properties belong to a draft.
export function equipmentDraft(source: EquipmentDraft): EquipmentDraft {
  const {
    name,
    note,
    animationType,
    hasValve,
    customShapeSvg,
    customValveSvg,
    customValveOpenSvg,
    customPourAnimations,
  } = source;
  return {
    name,
    note,
    animationType,
    hasValve,
    customShapeSvg,
    customValveSvg,
    customValveOpenSvg,
    customPourAnimations,
  };
}

export function newEquipmentId(type: CustomEquipment['animationType']) {
  return `custom-${type}-${Date.now()}-${nanoid(7)}`;
}

export function isPresetId(id: string) {
  return equipmentList.some(preset => preset.id === id);
}

/** Reordering and removing a method also change the collection. */
export function methodVersion(record?: CustomMethodRecord): number {
  if (!record) return 0;
  return (
    record.timestamp ??
    Math.max(0, ...record.methods.map(m => m.timestamp ?? 0))
  );
}

export function nextVersion(previous = 0): number {
  return Math.max(Date.now(), previous + 1);
}
