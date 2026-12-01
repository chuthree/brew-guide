import type { BrewingNote } from '@/lib/core/config';
import {
  brewingNoteImageRepository,
  coffeeBeanImageRepository,
} from '@/lib/data/repositories';
import type { CoffeeBean } from '@/types/app';
import { favoriteRoaster, rankBeanCategories } from './categoryStats';

const categories = ['origin', 'variety', 'process'] as const;

async function loadNoteCovers(notes: BrewingNote[], signal: AbortSignal) {
  const stored = new Set(
    await brewingNoteImageRepository
      .getNoteIds(notes.map(note => note.id))
      .catch(() => [])
  );
  const covers = new Map<string, string>();
  for (const note of notes) {
    if (signal.aborted) break;
    const fallback = note.images?.[0] || note.image;
    const cover = stored.has(note.id)
      ? (
          await brewingNoteImageRepository.getImages(note.id).catch(() => [])
        )[0] || fallback
      : fallback;
    if (cover) covers.set(note.id, cover);
    if (covers.size === 10) break;
  }
  return covers;
}

export async function loadScreenImages(
  screen: number,
  beans: CoffeeBean[],
  notes: BrewingNote[],
  storedIds: ReadonlySet<string>,
  signal: AbortSignal
) {
  const hasImage = (bean: CoffeeBean) =>
    storedIds.has(bean.id) || Boolean(bean.image?.trim());
  const firstIds = (list: CoffeeBean[], count: number) =>
    list
      .filter(hasImage)
      .slice(0, count)
      .map(bean => bean.id);
  const categoryIds = (category: (typeof categories)[number], count: number) =>
    rankBeanCategories(beans, category, hasImage)
      .slice(0, count)
      .flatMap(item => (item.imageBean ? [item.imageBean.id] : []));

  let ids: string[] = [];
  let storyNotes = notes;
  switch (screen) {
    case 0:
    case 2:
      ids = firstIds(beans, screen === 0 ? 12 : 5);
      break;
    case 1:
      ids = firstIds(favoriteRoaster(beans).beans, 6);
      break;
    case 4:
    case 5:
    case 6:
      ids = categoryIds(categories[screen - 4], 10);
      break;
    case 7:
    case 8: {
      const covers = await loadNoteCovers(notes, signal);
      storyNotes = notes.map(note => ({ ...note, image: covers.get(note.id) }));
      ids = firstIds(beans, 10 - covers.size);
      break;
    }
    case 9:
      ids = [
        ...firstIds(favoriteRoaster(beans).beans, 1),
        ...categories.flatMap(category => categoryIds(category, 1)),
      ];
      break;
  }

  const selected = new Set(ids);
  const sources = new Map(
    await Promise.all(
      beans
        .filter(bean => selected.has(bean.id))
        .map(async bean => {
          let source = bean.image;
          if (storedIds.has(bean.id) && !signal.aborted) {
            source =
              (await coffeeBeanImageRepository
                .getSource(bean.id, { mode: 'original' })
                .catch(() => undefined)) || source;
            if (!source && !signal.aborted) {
              source = await coffeeBeanImageRepository
                .getSource(bean.id, { mode: 'thumbnail' })
                .catch(() => undefined);
            }
          }
          return [bean.id, source] as const;
        })
    )
  );
  const storyBeans = beans.map(bean => ({
    ...bean,
    image: sources.get(bean.id),
  }));
  const first = storyBeans
    .flatMap(bean => (bean.image ? [bean.image] : []))
    .slice(0, 5);
  const beanImages = first.length
    ? Array.from({ length: 5 }, (_, index) => first[index % first.length])
    : [];
  return { beans: storyBeans, notes: storyNotes, beanImages };
}
