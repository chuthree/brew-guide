import {
  EQUIPMENT_ANIMATION_TYPE_TO_ID,
  type CustomEquipment,
  type Method,
} from '@/lib/core/config';
import type { CustomMethodRecord } from '@/lib/data/contracts';
import {
  equipmentDraft,
  isPresetId,
  methodVersion,
} from '@/lib/equipment/catalog';

function cloudVersion(id: string, updatedAt: unknown) {
  const timestamp = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
  if (!id || !Number.isFinite(timestamp))
    throw new Error(`无效的云端记录版本：${id}`);
  return timestamp;
}

/** Supabase's row key and version are the same for scans and realtime events. */
export function readEquipment(
  id: string,
  data: unknown,
  updatedAt: unknown
): CustomEquipment {
  const record = data as Partial<CustomEquipment> | null;
  if (
    record?.id !== id ||
    isPresetId(id) ||
    record.isCustom !== true ||
    typeof record.name !== 'string' ||
    !record.name.trim() ||
    !record.animationType ||
    (record.animationType !== 'custom' &&
      !Object.hasOwn(EQUIPMENT_ANIMATION_TYPE_TO_ID, record.animationType)) ||
    (record.customPourAnimations !== undefined &&
      !Array.isArray(record.customPourAnimations))
  ) {
    throw new Error(`云端 custom_equipments 记录无效或 ID 不一致：${id}`);
  }
  return {
    ...equipmentDraft(record as CustomEquipment),
    id,
    isCustom: true,
    timestamp: cloudVersion(id, updatedAt),
  };
}

export function readMethods(
  equipmentId: string,
  data: unknown,
  updatedAt: unknown
) {
  const record = data as Partial<CustomMethodRecord> | null;
  if (
    record?.equipmentId !== equipmentId ||
    !Array.isArray(record.methods) ||
    record.methods.some(
      method =>
        !method ||
        typeof method.name !== 'string' ||
        !method.name.trim() ||
        !Array.isArray(method.params?.stages)
    )
  ) {
    throw new Error(
      `云端 custom_methods 记录无效或器具 ID 不一致：${equipmentId}`
    );
  }
  return {
    equipmentId,
    methods: record.methods,
    timestamp: cloudVersion(equipmentId, updatedAt),
  };
}

export function equipmentUpload(record: { id: string; timestamp?: number }) {
  const updated_at = new Date(record.timestamp ?? 0).toISOString();
  return {
    id: record.id,
    data: readEquipment(record.id, record, updated_at),
    updated_at,
  };
}

export function methodsForSync(record: CustomMethodRecord) {
  return {
    id: record.equipmentId,
    methods: record.methods,
    timestamp: methodVersion(record),
  };
}

export function methodsUpload(record: {
  id: string;
  methods: Method[];
  timestamp: number;
}) {
  return {
    id: record.id,
    data: { equipmentId: record.id, methods: record.methods },
    updated_at: new Date(record.timestamp).toISOString(),
  };
}
