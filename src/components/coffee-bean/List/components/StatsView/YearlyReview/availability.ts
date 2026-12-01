import { useMemo, useSyncExternalStore } from 'react';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import { useBrewingNoteStore } from '@/lib/stores/brewingNoteStore';
import type { CoffeeBean } from '@/types/app';
import type { BrewingNote } from '@/lib/core/config';
import { MIN_REVIEW_BEANS } from './constants';

const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * 以 `year * 12 + monthIndex` 编码当前本地年月，作为稳定原始快照。
 */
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
    notify();
    const remaining = Math.max(1000, getNextMonthStartMs(new Date()) - Date.now());
    // 浏览器定时器的最长延迟为 2^31 - 1 毫秒。
    timer = window.setTimeout(schedule, Math.min(remaining, MAX_TIMEOUT_MS));
  };
  schedule();
  document.addEventListener('visibilitychange', schedule);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', schedule);
  };
}

/**
 * 过滤指定年份的咖啡豆（生豆按购买日期，熟豆按烘焙日期）。
 */
export function filterBeansByYear(
  beans: CoffeeBean[],
  year: number
): CoffeeBean[] {
  const yearPrefix = String(year);
  return beans.filter(bean => {
    const date =
      bean.beanState === 'green' ? bean.purchaseDate : bean.roastDate;
    return date?.slice(0, 4) === yearPrefix;
  });
}

/**
 * 过滤指定年份的手动冲煮记录。
 */
export function filterNotesByYear(
  notes: BrewingNote[],
  year: number
): BrewingNote[] {
  return notes.filter(
    note => !note.source && new Date(note.timestamp).getFullYear() === year
  );
}

/**
 * 判断指定年份的数据是否满足年度回顾门槛（至少 5 款豆子且至少 1 条冲煮记录）。
 */
export function hasEnoughReviewDataForYear(
  beans: CoffeeBean[],
  notes: BrewingNote[],
  year: number
): boolean {
  const yearPrefix = String(year);
  let beanCount = 0;
  for (const bean of beans) {
    const date =
      bean.beanState === 'green' ? bean.purchaseDate : bean.roastDate;
    if (date?.slice(0, 4) === yearPrefix) {
      beanCount += 1;
      if (beanCount >= MIN_REVIEW_BEANS) break;
    }
  }
  if (beanCount < MIN_REVIEW_BEANS) return false;
  return notes.some(
    note => !note.source && new Date(note.timestamp).getFullYear() === year
  );
}

/**
 * 返回当前年度窗口对应的回顾年份：
 * - 每年 12 月：当年
 * - 次年 1 月：上一年
 * - 其余月份：null（不主动弹出提醒或「全部」视图 Banner）
 */
export function getActiveReviewWindowYear(yearMonth: number): number | null {
  const currentYear = Math.floor(yearMonth / 12);
  const monthIndex = yearMonth % 12;
  if (monthIndex === 11) return currentYear;
  if (monthIndex === 0) return currentYear - 1;
  return null;
}

/**
 * 判断指定年份是否已到达可查看时间：
 * - 往年：随时可看
 * - 当年：12 月 1 日起解锁
 * - 未来年份：不可看
 */
export function isYearReviewUnlocked(year: number, yearMonth: number): boolean {
  const currentYear = Math.floor(yearMonth / 12);
  const monthIndex = yearMonth % 12;
  if (year < currentYear) return true;
  if (year === currentYear) return monthIndex === 11;
  return false;
}

/**
 * 解析统计页「按年」筛选中的年份字符串（如 "2025"）。
 */
export function parseSelectedReviewYear(
  selectedDate: string | null | undefined
): number | null {
  if (!selectedDate || !/^\d{4}$/.test(selectedDate)) return null;
  const parsed = Number(selectedDate);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * 当前处于年度回顾窗口且该年数据满足门槛时，返回对应的年份；否则返回 null。
 */
export function useActiveYearlyReviewYear(): number | null {
  const yearMonth = useSyncExternalStore(
    subscribeToCalendarMonth,
    getCurrentYearMonth,
    getServerSnapshot
  );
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

/**
 * 返回所有已解锁且满足数据门槛的年度回顾年份（按年份降序排列）。
 */
export function useAvailableReviewYears(): number[] {
  const yearMonth = useSyncExternalStore(
    subscribeToCalendarMonth,
    getCurrentYearMonth,
    getServerSnapshot
  );
  const beans = useCoffeeBeanStore(state => state.beans);
  const notes = useBrewingNoteStore(state => state.notes);

  return useMemo(() => {
    if (yearMonth === null) return [];
    const candidateYears = new Set<number>();
    for (const bean of beans) {
      const date =
        bean.beanState === 'green' ? bean.purchaseDate : bean.roastDate;
      const year = parseSelectedReviewYear(date?.slice(0, 4));
      if (year !== null) candidateYears.add(year);
    }
    return Array.from(candidateYears)
      .filter(
        year =>
          isYearReviewUnlocked(year, yearMonth) &&
          hasEnoughReviewDataForYear(beans, notes, year)
      )
      .sort((a, b) => b - a);
  }, [yearMonth, beans, notes]);
}
