import type { BrewingNote } from '@/lib/core/config';
import type { CoffeeBean } from '@/types/app';
import {
  formatInventoryAmount,
  parseCoffeeBeanAmount,
} from '@/lib/coffee-beans/amount';
import {
  brewingNoteSnapshot,
  RecordConflictError,
} from '@/lib/data/recordConflict';
import { renamedNoteBeanInfo } from '@/lib/data/roasterRename';
import { getBrewingNoteImages } from './imageRecords';
import { nanoid } from 'nanoid';
import type { AppSettings } from '@/lib/data/models';
import type { PendingOperation } from '@/lib/supabase/realtime/types';

export interface BrewingNoteSaveOptions {
  /** Full record as opened in the editor, including its original images. */
  expectedRecord?: BrewingNote;
  newBean?: CoffeeBean;
  initializeBeanId?: string;
}

export type InventoryWriteOptions<T = BrewingNoteSaveOptions> =
  | (T & { origin?: 'local' })
  | { origin: 'remote'; expectedRecord?: never };

export class BrewingNoteEditConflict extends RecordConflictError {
  readonly logs: string[];

  constructor(expected: BrewingNote, current?: BrewingNote) {
    super(current ? undefined : '记录已删除，无法保存。');
    this.logs = [
      `expectedUpdatedAt=${expected.updatedAt ?? expected.timestamp}`,
      `actualUpdatedAt=${current ? (current.updatedAt ?? current.timestamp) : 'missing'}`,
      `recordExists=${Boolean(current)}`,
      `source=${expected.source ?? 'brewing'}`,
    ];
  }
}

function reconcileBrewingNoteEdit(
  next: BrewingNote,
  expected: BrewingNote,
  current: BrewingNote | undefined
): BrewingNote {
  if (!current) throw new BrewingNoteEditConflict(expected);
  const conflict = () => new BrewingNoteEditConflict(expected, current);
  const images = getBrewingNoteImages(current);
  const originalImages = getBrewingNoteImages(expected);
  if (
    images.length !== originalImages.length ||
    images.some((image, index) => image !== originalImages[index])
  )
    throw conflict();

  // A roaster rename can also remove the old roaster prefix from the bean name.
  const baseline = { ...expected, updatedAt: current.updatedAt };
  const before = expected.coffeeBeanInfo;
  const after = current.coffeeBeanInfo;
  if (before && after?.roaster && before.roaster !== after.roaster) {
    baseline.coffeeBeanInfo = renamedNoteBeanInfo(before, after.roaster);
    if (next.beanId === expected.beanId && next.coffeeBeanInfo) {
      const info = next.coffeeBeanInfo;
      for (const key of ['name', 'roaster'] as const) {
        if (before[key] === after[key]) continue;
        if (info[key] !== before[key] && info[key] !== after[key])
          throw conflict();
      }
      next = {
        ...next,
        coffeeBeanInfo: {
          ...info,
          name: before.name === after.name ? info.name : after.name,
          roaster: after.roaster,
        },
      };
    }
  }
  if (brewingNoteSnapshot(baseline) !== brewingNoteSnapshot(current))
    throw conflict();
  return next;
}

export interface BrewingNoteInventoryChanges {
  origin: 'local' | 'remote';
  note?: BrewingNote;
  beans: CoffeeBean[];
  created: boolean;
  unchanged?: boolean;
  deletedAt?: number;
  queued?: boolean;
}

/** The outbox is committed together with the note, images and stock. */
export function inventorySyncOperations(
  changes: BrewingNoteInventoryChanges,
  noteId: string,
  settings: AppSettings | undefined
): PendingOperation[] {
  if (
    changes.origin === 'remote' ||
    changes.unchanged ||
    !settings?.supabaseSync?.enabled ||
    (settings.activeSyncType && settings.activeSyncType !== 'supabase')
  )
    return [];
  const timestamp = Date.now();
  return [
    ...changes.beans.map(bean => ({
      table: 'coffee_beans' as const,
      recordId: bean.id,
      type: 'upsert' as const,
    })),
    {
      table: 'brewing_notes' as const,
      recordId: noteId,
      type: changes.note ? ('upsert' as const) : ('delete' as const),
    },
  ].map(operation => ({
    ...operation,
    id: nanoid(),
    timestamp: changes.note
      ? timestamp
      : Math.max(timestamp, changes.deletedAt ?? 0),
    retryCount: 0,
  }));
}

export function getBrewingNoteInventoryDeduction(note: BrewingNote): number {
  const dose = parseCoffeeBeanAmount(note.params?.coffee) ?? 0;
  return Math.min(
    dose,
    parseCoffeeBeanAmount(note.inventoryDeductedGrams) ?? dose
  );
}

export function getBrewingNoteDeductionTarget(
  note: BrewingNote,
  previous?: BrewingNote
): number {
  const dose = parseCoffeeBeanAmount(note.params?.coffee) ?? 0;
  if (
    previous?.inventoryDeductedGrams === undefined ||
    previous.source ||
    previous.beanId !== note.beanId
  ) {
    return dose;
  }

  // Replenished stock only covers new usage, never a shortfall from a past brew.
  const previousDose = parseCoffeeBeanAmount(previous.params?.coffee) ?? 0;
  return Math.min(
    dose,
    getBrewingNoteInventoryDeduction(previous) +
      Math.max(0, dose - previousDose)
  );
}

export function setBrewingNoteInventoryDeduction(
  note: BrewingNote,
  deduction: number | undefined
): void {
  const dose = parseCoffeeBeanAmount(note.params?.coffee) ?? 0;
  if (deduction !== undefined && deduction < dose) {
    note.inventoryDeductedGrams = Number(formatInventoryAmount(deduction));
  } else {
    delete note.inventoryDeductedGrams;
  }
}

function stockEffect(note: BrewingNote | undefined): number {
  if (!note?.beanId) return 0;
  if (note.source === 'roasting') {
    throw new Error('请使用烘焙流程修改烘焙记录');
  }
  if (note.source === 'capacity-adjustment') {
    const change = note.changeRecord?.capacityAdjustment?.changeAmount;
    if (typeof change !== 'number' || !Number.isFinite(change)) {
      throw new Error('容量调整记录无效，请重新打开后再保存');
    }
    return change;
  }
  return -brewUsage(note);
}

/** Manual adjustments belong to the stock base, roasting has its own inventory. */
export function brewUsage(note: BrewingNote): number {
  if (note.source === 'quick-decrement') {
    return (
      parseCoffeeBeanAmount(note.quickDecrementAmount ?? note.params?.coffee) ??
      0
    );
  }
  return note.source ? 0 : getBrewingNoteInventoryDeduction(note);
}

/** A refund above capacity is discarded, including in the basis for future brews. */
export function stockFromUsage(
  bean: CoffeeBean,
  base: number,
  used: number
): CoffeeBean {
  const capacity = parseCoffeeBeanAmount(bean.capacity) || Infinity;
  const stockBaseGrams = Number(
    formatInventoryAmount(Math.min(base, capacity + used))
  );
  return {
    ...bean,
    stockBaseGrams,
    remaining: formatInventoryAmount(Math.max(0, stockBaseGrams - used)),
  };
}

export function totalBrewUsage(notes: BrewingNote[]) {
  return notes.reduce((sum, note) => sum + brewUsage(note), 0);
}

/** The gap is usage already reflected in the balance while history downloads. */
export function accountedUsage(bean: CoffeeBean, recorded: number) {
  const remaining = parseCoffeeBeanAmount(bean.remaining) ?? 0;
  return Math.max(recorded, (bean.stockBaseGrams ?? 0) - remaining);
}

/** A stocktake replaces the amount on hand without erasing earlier brews. */
export function applyStockCorrection(
  previous: CoffeeBean,
  edited: CoffeeBean,
  recorded: number,
  usageChange = 0
): CoffeeBean {
  const remaining = parseCoffeeBeanAmount(edited.remaining);
  if (remaining === null || edited.beanState === 'green') {
    const { stockBaseGrams: _base, ...bean } = edited;
    return bean;
  }
  const used = accountedUsage(previous, recorded) + usageChange;
  return {
    ...edited,
    stockBaseGrams: Number(formatInventoryAmount(remaining + used)),
  };
}

/** A local debit is new. A remote debit may already be in the downloaded balance.
 * Only a reduction in this note's dose can release previously charged stock. */
export function applyBrewDelta(
  bean: CoffeeBean,
  recorded: number,
  delta: number,
  origin: 'local' | 'remote'
): CoffeeBean {
  const remaining = parseCoffeeBeanAmount(bean.remaining) ?? 0;
  const base = bean.stockBaseGrams ?? remaining + recorded;
  const used = accountedUsage(bean, recorded);
  const nextUsed =
    origin === 'remote' && delta < 0
      ? Math.max(used, recorded - delta)
      : used - delta;
  return stockFromUsage(bean, base, nextUsed);
}

interface InventoryReader {
  getBean(id: string): Promise<CoffeeBean | undefined>;
  listByBeanId(id: string): Promise<BrewingNote[]>;
}

async function recordedUsage(inventory: InventoryReader, id: string) {
  return totalBrewUsage(await inventory.listByBeanId(id));
}

function usageForBean(id: string, note?: BrewingNote) {
  return note?.beanId === id ? brewUsage(note) : 0;
}

/** A remote note already contains the actual deduction and its version.
 * Replace its contribution by ID, without running a second local command. */
async function mergeRemoteNote(
  note: BrewingNote | undefined,
  previous: BrewingNote | undefined,
  inventory: InventoryReader
): Promise<BrewingNoteInventoryChanges> {
  const beans: CoffeeBean[] = [];
  for (const id of new Set([previous?.beanId, note?.beanId])) {
    if (!id) continue;
    const before = usageForBean(id, previous);
    const after = usageForBean(id, note);
    if (before === after) continue;
    const bean = await inventory.getBean(id);
    if (
      !bean ||
      bean.beanState === 'green' ||
      parseCoffeeBeanAmount(bean.remaining) === null
    )
      continue;
    const updated = applyBrewDelta(
      bean,
      await recordedUsage(inventory, id),
      before - after,
      'remote'
    );
    if (
      updated.remaining !== bean.remaining ||
      updated.stockBaseGrams !== bean.stockBaseGrams
    )
      beans.push(updated);
  }
  return { origin: 'remote', note, beans, created: !previous };
}

/** Read and compute inside the backend transaction; publish only after commit. */
export async function prepareBrewingNoteInventory(
  next: BrewingNote | undefined,
  previous: BrewingNote | undefined,
  inventory: InventoryReader,
  options: InventoryWriteOptions = {}
): Promise<BrewingNoteInventoryChanges> {
  if (options.origin === 'remote')
    return mergeRemoteNote(next, previous, inventory);
  if (next && previous && !options.expectedRecord) {
    // A create retry keeps its original ID and must never apply stock twice.
    return {
      origin: 'local',
      note: previous,
      beans: [],
      created: false,
      unchanged: true,
    };
  }
  if (next && options.expectedRecord)
    next = reconcileBrewingNoteEdit(next, options.expectedRecord, previous);

  const now = Date.now();
  let note = next
    ? {
        ...next,
        updatedAt: Math.max(
          now,
          (previous?.updatedAt ?? previous?.timestamp ?? 0) + 1
        ),
      }
    : undefined;
  const beans = new Map<string, CoffeeBean>();
  for (const id of new Set([previous?.beanId, note?.beanId])) {
    if (!id) continue;
    let bean = await inventory.getBean(id);
    if (!bean && options.newBean?.id === id) bean = options.newBean;
    if (bean) beans.set(id, bean);
  }

  const changedBeans = new Map<string, CoffeeBean>();
  if (note?.beanId && !previous && options.initializeBeanId === note.beanId) {
    const bean = beans.get(note.beanId);
    if (!bean) throw new Error('咖啡豆不存在，请重新选择');
    const amount = note.source
      ? -stockEffect(note)
      : getBrewingNoteDeductionTarget(note);
    const initialized = {
      ...bean,
      capacity: amount > 0 ? `${formatInventoryAmount(amount)}g` : '',
      remaining: formatInventoryAmount(amount),
    };
    delete initialized.stockBaseGrams;
    beans.set(bean.id, initialized);
    changedBeans.set(bean.id, initialized);
  }
  if (note?.beanId && options.newBean?.id === note.beanId) {
    changedBeans.set(note.beanId, beans.get(note.beanId)!);
  }

  const reversal = -stockEffect(previous);
  if (note?.source === 'quick-decrement') {
    const bean = note.beanId ? beans.get(note.beanId) : undefined;
    if (!bean) throw new Error('咖啡豆不存在，请重新选择');
    const available =
      (parseCoffeeBeanAmount(bean.remaining) ?? 0) +
      (previous?.beanId === bean.id ? reversal : 0);
    const requestedAmount = -stockEffect(note);
    if (requestedAmount <= 0) throw new Error('用量须大于 0g');
    const amount = Math.min(requestedAmount, available);
    if (amount <= 0) {
      throw new Error(
        `咖啡豆不足，可用 ${formatInventoryAmount(Math.max(0, available))}g`
      );
    }
    note = {
      ...note,
      quickDecrementAmount: amount,
      params: { ...note.params, coffee: `${formatInventoryAmount(amount)}g` },
    };
  }

  let deduction =
    note?.beanId && !note.source
      ? getBrewingNoteDeductionTarget(note, previous)
      : undefined;
  const deltas = new Map<string, number>();
  if (previous?.beanId) deltas.set(previous.beanId, reversal);
  if (note?.beanId) {
    const effect = deduction === undefined ? stockEffect(note) : -deduction;
    deltas.set(note.beanId, (deltas.get(note.beanId) ?? 0) + effect);
  }
  const adjustment =
    previous?.source === 'capacity-adjustment' ||
    note?.source === 'capacity-adjustment';
  for (const [id, delta] of deltas) {
    // Converting an adjustment into an equal dose changes the basis even at zero net delta.
    const before = usageForBean(id, previous);
    if (
      Math.abs(delta) < 0.000001 &&
      (!adjustment || before === usageForBean(id, note))
    )
      continue;
    const bean = beans.get(id);
    if (!bean) {
      if (id === note?.beanId) throw new Error('咖啡豆不存在，请重新选择');
      continue;
    }
    const remaining = parseCoffeeBeanAmount(bean.remaining);
    if (remaining === null && bean.remaining?.trim()) {
      throw new Error('咖啡豆剩余量无效，请先修正库存');
    }
    const nextRemaining = (remaining ?? 0) + delta;
    if (nextRemaining < -0.000001) {
      const available =
        (remaining ?? 0) + (previous?.beanId === id ? reversal : 0);
      if (
        id !== note?.beanId ||
        deduction === undefined ||
        available < -0.000001
      ) {
        throw new Error(
          `咖啡豆不足，可用 ${formatInventoryAmount(Math.max(0, available))}g`
        );
      }
      deduction = Math.max(0, available);
      if (remaining === 0) continue;
    }
    const updated = { ...bean, timestamp: Math.max(now, bean.timestamp + 1) };
    const recorded = await recordedUsage(inventory, id);
    const after = note?.beanId === id ? (deduction ?? brewUsage(note)) : 0;
    if (bean.beanState === 'green' || adjustment) {
      const capacity = parseCoffeeBeanAmount(bean.capacity) || Infinity;
      updated.remaining = formatInventoryAmount(
        Math.min(capacity, Math.max(0, nextRemaining))
      );
      changedBeans.set(
        id,
        applyStockCorrection(bean, updated, recorded, after - before)
      );
    } else {
      changedBeans.set(
        id,
        applyBrewDelta(updated, recorded, before - after, 'local')
      );
    }
  }
  if (note) setBrewingNoteInventoryDeduction(note, deduction);
  if (!previous && note?.source === 'capacity-adjustment' && note.beanId) {
    const adjustment = note.changeRecord?.capacityAdjustment;
    const bean = beans.get(note.beanId);
    if (adjustment && bean) {
      note = {
        ...note,
        changeRecord: {
          ...note.changeRecord,
          capacityAdjustment: {
            ...adjustment,
            originalAmount: parseCoffeeBeanAmount(bean.remaining) ?? 0,
            newAmount:
              parseCoffeeBeanAmount(
                changedBeans.get(bean.id)?.remaining ?? bean.remaining
              ) ?? 0,
          },
        },
      };
    }
  }
  return {
    origin: 'local',
    note,
    beans: [...changedBeans.values()],
    created: !previous,
    ...(!note &&
      previous && {
        deletedAt: Math.max(
          now,
          (previous.updatedAt ?? previous.timestamp) + 1
        ),
      }),
  };
}
