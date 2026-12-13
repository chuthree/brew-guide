import type { CoffeeBean } from '@/types/app';
import type { BrewingNote } from '@/lib/core/config';
import {
  brewingNoteRepository,
  coffeeBeanRepository,
} from '@/lib/data/repositories';
import {
  accountedUsage,
  brewUsage,
  stockFromUsage,
  totalBrewUsage,
} from '@/lib/notes/inventory';

/** The winning bean sets the basis. A late bean must not undo locally recorded brews. */
export async function mergeBeanStock(remote: CoffeeBean, local?: CoffeeBean) {
  const base = remote.stockBaseGrams;
  if (base === undefined || local?.stockBaseGrams === undefined) return remote;
  // At zero, the balance alone cannot distinguish a finished bag from two offline overdrafts.
  const recorded = totalBrewUsage(
    await brewingNoteRepository.listByBeanId(remote.id)
  );
  return stockFromUsage(remote, base, accountedUsage(local, recorded));
}

export async function reconcileAllStock(notes: Iterable<BrewingNote>) {
  const totals = new Map<string, number>();
  for (const note of notes) {
    if (!note.beanId) continue;
    totals.set(note.beanId, (totals.get(note.beanId) ?? 0) + brewUsage(note));
  }
  const changed: CoffeeBean[] = [];
  for (const bean of await coffeeBeanRepository.list()) {
    if (bean.stockBaseGrams === undefined) continue;
    const next = stockFromUsage(
      bean,
      bean.stockBaseGrams,
      totals.get(bean.id) ?? 0
    );
    if (
      next.remaining !== bean.remaining ||
      next.stockBaseGrams !== bean.stockBaseGrams
    )
      changed.push(next);
  }
  if (changed.length) await coffeeBeanRepository.upsertMany(changed);
}
