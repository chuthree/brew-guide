import type { CoffeeBean } from '@/types/app';
import {
  getBeanCountries,
  getBeanOriginSummaries,
  getBeanProcesses,
  getBeanVarieties,
  getRoasterName,
} from '@/lib/utils/beanVarietyUtils';

const categoryValues = {
  origin: (bean: CoffeeBean) => {
    const countries = getBeanCountries(bean);
    return countries.length ? countries : getBeanOriginSummaries(bean);
  },
  variety: getBeanVarieties,
  process: getBeanProcesses,
};

export function rankBeanCategories(
  beans: CoffeeBean[],
  category: keyof typeof categoryValues,
  hasImage: (bean: CoffeeBean) => boolean = bean => Boolean(bean.image)
) {
  const counts = new Map<
    string,
    { name: string; count: number; imageBean?: CoffeeBean }
  >();
  for (const bean of beans) {
    for (const name of new Set(categoryValues[category](bean))) {
      const item = counts.get(name) ?? { name, count: 0 };
      item.count += 1;
      if (!item.imageBean && hasImage(bean)) item.imageBean = bean;
      counts.set(name, item);
    }
  }
  return Array.from(counts.values()).sort((a, b) => b.count - a.count);
}

export function favoriteRoaster(beans: CoffeeBean[]) {
  const groups = new Map<string, CoffeeBean[]>();
  for (const bean of beans) {
    const name = getRoasterName(bean);
    if (!name) continue;
    const group = groups.get(name);
    if (group) group.push(bean);
    else groups.set(name, [bean]);
  }
  let favorite = { name: '未知', beans: [] as CoffeeBean[] };
  for (const [name, group] of groups) {
    if (group.length > favorite.beans.length) favorite = { name, beans: group };
  }
  return favorite;
}
