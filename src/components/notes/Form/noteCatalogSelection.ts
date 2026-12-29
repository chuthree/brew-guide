import {
  callStoreActionInMutation,
  coordinateStoreActions,
} from '@/lib/data/storeMutationBoundary';
import type {
  BrewingNote,
  CustomEquipment,
  Method,
} from '@/lib/core/config';
import { loadCustomEquipments } from '@/lib/stores/customEquipmentStore';
import { loadCustomMethods } from '@/lib/stores/customMethodStore';
import { useSettingsStore } from '@/lib/stores/settingsStore';
import {
  buildNoteReferenceCatalog,
  resolveNoteReferences,
} from '@/lib/notes/catalogReferences';

export type NoteSelection = Pick<
  BrewingNote,
  | 'equipment'
  | 'method'
  | 'equipmentId'
  | 'methodId'
  | 'equipmentName'
  | 'methodName'
>;

export const pickNoteSelection = (note: NoteSelection): NoteSelection => ({
  equipment: note.equipment,
  method: note.method,
  equipmentId: note.equipmentId,
  methodId: note.methodId,
  equipmentName: note.equipmentName,
  methodName: note.methodName,
});

export function resolvePickerSelection(
  input: { equipment?: string; method?: string },
  customEquipments: CustomEquipment[],
  customMethodsByEquipment: Record<string, Method[]>,
  equipmentNameOverrides?: Record<string, string>
): { equipmentId: string; methodKey: string } {
  if (!input.equipment && !input.method) {
    return { equipmentId: '', methodKey: '' };
  }
  const catalog = buildNoteReferenceCatalog(
    customEquipments,
    Object.entries(customMethodsByEquipment).map(([equipmentId, methods]) => ({
      equipmentId,
      methods,
    })),
    equipmentNameOverrides
  );
  const resolved = resolveNoteReferences(input, catalog);
  const equipmentId = resolved.equipmentId || input.equipment || '';
  const methodKey =
    resolved.methodId && !resolved.methodId.startsWith('preset:')
      ? resolved.methodId
      : resolved.methodName || input.method || '';
  return { equipmentId, methodKey };
}

async function resolveFormNoteSelectionRaw(
  input: NoteSelection,
  previous?: NoteSelection
): Promise<NoteSelection> {
  const [equipment, methods] = await Promise.all([
    callStoreActionInMutation(loadCustomEquipments),
    callStoreActionInMutation(loadCustomMethods),
  ]);
  const catalog = buildNoteReferenceCatalog(
    equipment,
    Object.entries(methods).map(([equipmentId, methods]) => ({
      equipmentId,
      methods,
    })),
    useSettingsStore.getState().settings.equipmentNameOverrides
  );
  return resolveNoteReferences(input, catalog, previous);
}

export const resolveFormNoteSelection = coordinateStoreActions(
  { resolve: resolveFormNoteSelectionRaw },
  ['resolve']
).resolve;
