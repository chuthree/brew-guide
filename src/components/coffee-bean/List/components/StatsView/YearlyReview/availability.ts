import { useMemo, useSyncExternalStore } from 'react';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import { useBrewingNoteStore } from '@/lib/stores/brewingNoteStore';
import type { CoffeeBean } from '@/types/app';
import type { BrewingNote } from '@/lib/core/config';
import { MIN_REVIEW_BEANS } from './constants';

const MAX_TIMEOUT_MS = 2_147_483_647;

/** 以 `year * 12 + monthIndex` 编码当前本地年月，作为稳定原始快照。 */
const getCurrentYearMonth = (): number => {
  const now = new Date();
  return now.getFullYear() * 12 + now.getMonth();
};

const getServerSnapshot = (): number | null => null;

const getNextMonthStartMs = (now: Date): number =>
  new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0).getTime();

function subscribeToCalendarMonth(notify: () => void) {
  let timer: number;
  const schedule = () => {
    window.clearTimeout(timer);
    const remaining = Math.max(
      1000,
      getNextMonthStartMs(new Date()) - Date.now()
    );
    // 浏览器定时器的最长延迟为 2^31 - 1 毫秒。
    timer = window.setTimeout(() => {
      notify();
      schedule();
    }, Math.min(remaining, MAX_TIMEOUT_MS));
  };
  const handleVisibilityChange = () => {
    notify();
    schedule();
  };
  schedule();
  document.addEventListener('visibilitychange', handleVisibilityChange);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  };
}

const useCurrentYearMonth = (): number | null =>
  useSyncExternalStore(
    subscribeToCalendarMonth,
    getCurrentYearMonth,
    getServerSnapshot
  );

const parseYearFromDateString = (dateStr?: string): number | null => {
  const match = dateStr?.trim().match(/^(\d{4})/);
  return match ? Number(match[1]) : null;
};

const getTimestampYear = (timestamp?: number): number | null => {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return null;
  }
  const year = new Date(timestamp).getFullYear();
  return Number.isNaN(year) ? null : year;
};

/**
 * 解析咖啡豆归属的回顾年份：
 * - 优先使用业务日期（生豆取购买日期，熟豆取烘焙日期）
 * - 未填写业务日期时，回退到添加时间（createdAt ?? timestamp）
 */
const getBeanReviewYear = (bean: CoffeeBean): number | null => {
  const businessDate =
    bean.beanState === 'green' ? bean.purchaseDate : bean.roastDate;
  return (
    parseYearFromDateString(businessDate) ??
    getTimestampYear(bean.createdAt ?? bean.timestamp)
  );
};

const hasEnoughReviewDataForYear = (
  beans: CoffeeBean[],
  notes: BrewingNote[],
  year: number
): boolean => {
  let beanCount = 0;
  for (const bean of beans) {
    if (getBeanReviewYear(bean) === year) {
      beanCount += 1;
      if (beanCount >= MIN_REVIEW_BEANS) break;
    }
  }
  return (
    beanCount >= MIN_REVIEW_BEANS &&
    notes.some(note => getTimestampYear(note.timestamp) === year)
  );
};

/** 每年 12 月对应当年，次年 1 月对应上一年，其余月份不主动提醒。 */
const getActiveReviewWindowYear = (yearMonth: number): number | null => {
  const currentYear = Math.floor(yearMonth / 12);
  const monthIndex = yearMonth % 12;
  if (monthIndex === 11) return currentYear;
  if (monthIndex === 0) return currentYear - 1;
  return null;
};

/** 往年随时可看；当年 12 月 1 日起解锁；未来年份不可看。 */
const isYearReviewUnlocked = (year: number, yearMonth: number): boolean => {
  const currentYear = Math.floor(yearMonth / 12);
  const monthIndex = yearMonth % 12;
  return year < currentYear || (year === currentYear && monthIndex === 11);
};

/** 过滤指定年份的咖啡豆。 */
export function filterBeansByYear(
  beans: CoffeeBean[],
  year: number
): CoffeeBean[] {
  return beans.filter(bean => getBeanReviewYear(bean) === year);
}

/** 过滤指定年份的记录（不区分记录类型）。 */
export function filterNotesByYear(
  notes: BrewingNote[],
  year: number
): BrewingNote[] {
  return notes.filter(note => getTimestampYear(note.timestamp) === year);
}

/** 当前处于年度回顾提醒窗口且该年数据满足门槛时返回对应年份，否则返回 null。 */
export function useActiveYearlyReviewYear(): number | null {
  const yearMonth = useCurrentYearMonth();
  const beans = useCoffeeBeanStore(state => state.beans);
  const notes = useBrewingNoteStore(state => state.notes);

  return useMemo(() => {
    if (yearMonth === null) return null;
    const targetYear = getActiveReviewWindowYear(yearMonth);
    if (targetYear === null) return null;
    return hasEnoughReviewDataForYear(beans, notes, targetYear)
      ? targetYear
      : null;
  }, [yearMonth, beans, notes]);
}

/** 返回所有已解锁且满足数据门槛的年度回顾年份（按年份降序排列）。 */
export function useAvailableReviewYears(): number[] {
  const yearMonth = useCurrentYearMonth();
  const beans = useCoffeeBeanStore(state => state.beans);
  const notes = useBrewingNoteStore(state => state.notes);

  return useMemo(() => {
    if (yearMonth === null) return [];

    const beanCountByYear = new Map<number, number>();
    for (const bean of beans) {
      const year = getBeanReviewYear(bean);
      if (year !== null) {
        beanCountByYear.set(year, (beanCountByYear.get(year) ?? 0) + 1);
      }
    }

    const yearsWithNotes = new Set<number>();
    for (const note of notes) {
      const year = getTimestampYear(note.timestamp);
      if (year !== null) yearsWithNotes.add(year);
    }

    const availableYears: number[] = [];
    for (const [year, count] of beanCountByYear) {
      if (
        count >= MIN_REVIEW_BEANS &&
        yearsWithNotes.has(year) &&
        isYearReviewUnlocked(year, yearMonth)
      ) {
        availableYears.push(year);
      }
    }

    return availableYears.sort((a, b) => b - a);
  }, [yearMonth, beans, notes]);
}
