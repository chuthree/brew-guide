'use client';

import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import ReviewGradient from './ReviewGradient';
import { X } from 'lucide-react';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import { useBrewingNoteStore } from '@/lib/stores/brewingNoteStore';
import { useSettingsStore } from '@/lib/stores/settingsStore';
import { useCoffeeBeanImageIdsState } from '@/lib/hooks/useCoffeeBeanImage';
import { parseNum } from '@/lib/statistics/recordMetrics';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

import {
  TOTAL_SCREENS,
  REVIEW_YEAR,
  REPLAY_TITLE,
  PROGRESS_SCREENS,
  WELCOME_THEME,
  SCREEN_THEMES,
  ENDING_THEME,
  REPORT_THEME,
  SCREEN_DURATIONS,
} from './constants';
import { useColorTransition } from './hooks';
import ScreenContent from './screens/ScreenContent';

// 注册 GSAP React 插件
gsap.registerPlugin(useGSAP);

interface StoryProps {
  showWelcome: boolean;
  onReady: () => void;
  onClose: () => void;
}

export default function YearlyReviewStory({
  showWelcome,
  onReady,
  onClose,
}: StoryProps) {
  // 当前进度（0-2，对应 3 个屏幕）
  const [currentScreen, setCurrentScreen] = useState(0);
  // 滑动方向：1 = 向右/下一个，-1 = 向左/上一个
  const [direction, setDirection] = useState(0);
  // 是否已经开始播放动画
  const [hasStarted, setHasStarted] = useState(false);
  const username = useSettingsStore(
    state => state.settings.username?.trim().toUpperCase() || 'COFFEE'
  );

  const allBeans = useCoffeeBeanStore(state => state.beans);
  const allNotes = useBrewingNoteStore(state => state.notes);
  const beans = useMemo(
    () =>
      allBeans.filter(bean => {
        const date =
          bean.beanState === 'green' ? bean.purchaseDate : bean.roastDate;
        return date?.slice(0, 4) === String(REVIEW_YEAR);
      }),
    [allBeans]
  );
  const notes = useMemo(
    () =>
      allNotes.filter(
        note =>
          !note.source && new Date(note.timestamp).getFullYear() === REVIEW_YEAR
      ),
    [allNotes]
  );
  const { imageIds, isLoaded } = useCoffeeBeanImageIdsState(
    beans.map(bean => bean.id),
    { side: 'front' }
  );

  const totalWeight = useMemo(
    () => beans.reduce((sum, bean) => sum + parseNum(bean.capacity), 0),
    [beans]
  );

  // 开始播放动画
  const handleStart = () => {
    setHasStarted(true);
  };

  // 导航到上一屏
  const goToPrevScreen = () => {
    if (!hasStarted) return;
    if (currentScreen > 0) {
      setDirection(-1);
      setCurrentScreen(prev => prev - 1);
    }
  };

  // 导航到下一屏
  const goToNextScreen = () => {
    if (!hasStarted) return;
    if (currentScreen < TOTAL_SCREENS - 1) {
      setDirection(1);
      setCurrentScreen(prev => prev + 1);
    }
  };

  // 重播 - 重置到欢迎页
  const handleReplay = () => {
    setDirection(-1);
    setCurrentScreen(0);
    setHasStarted(false);
  };

  // 根据当前屏幕选择主题颜色
  const getCurrentTheme = () => {
    if (!hasStarted) return WELCOME_THEME;
    // 最后一屏使用报告主题（咖啡棕）
    if (currentScreen === TOTAL_SCREENS - 1) return REPORT_THEME;
    // 倒数第二屏使用结束主题（蓝色）
    if (currentScreen === TOTAL_SCREENS - 2) return ENDING_THEME;
    // 其他屏幕使用对应主题
    return SCREEN_THEMES[currentScreen] || WELCOME_THEME;
  };

  const currentTheme = getCurrentTheme();

  // 使用颜色过渡 Hook 实现平滑切换
  const transitionedColors = useColorTransition(currentTheme.colors, 800);

  return (
    <>
      {/* GrainGradient 背景 - 横向拉丝波浪效果 */}
      <div className="absolute inset-0 overflow-hidden">
        <ReviewGradient
          colors={transitionedColors}
          speed={0.8}
          onReady={onReady}
        />
        {/* 底部渐变遮罩 */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/4"
          style={{
            background: `linear-gradient(0deg, ${transitionedColors[2]}cc 0%, transparent 100%)`,
          }}
        />
      </div>

      {/* 主内容区域 */}
      {showWelcome && (
        <div className="relative flex h-full flex-col pt-4">
          {/* 关闭按钮 - 右上角固定 */}
          <div className="relative z-10 flex justify-end px-4">
            <motion.button
              onClick={onClose}
              aria-label="关闭年度回顾"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white/70 backdrop-blur-sm transition-colors hover:bg-black/50 hover:text-white"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
            >
              <X size={18} />
            </motion.button>
          </div>

          {/* 进度条区域 - 仅在开始后显示，结束页和报告页不显示，带淡入动画 */}
          <AnimatePresence>
            {hasStarted && currentScreen < PROGRESS_SCREENS && (
              <motion.div
                className="relative z-10 mt-3 flex gap-1 px-4"
                initial={{ opacity: 0, filter: 'blur(8px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
              >
                {Array.from({ length: PROGRESS_SCREENS }).map((_, index) => (
                  <div
                    key={index}
                    className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/40"
                  >
                    {/* 已完成的进度条 - 直接显示满 */}
                    {index < currentScreen && (
                      <div className="h-full w-full bg-white/90" />
                    )}
                    {/* 当前进度条 - 带动画，时长跟随内容 */}
                    {index === currentScreen && (
                      <motion.div
                        key={`progress-${currentScreen}`}
                        className="h-full bg-white/90"
                        initial={{ width: '0%' }}
                        animate={{ width: '100%' }}
                        transition={{
                          duration: SCREEN_DURATIONS[currentScreen] || 5,
                          ease: 'linear',
                        }}
                      />
                    )}
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          {/* 标识区域 - 仅在开始后显示，结束页和报告页不显示，带淡入动画 */}
          <AnimatePresence>
            {hasStarted && currentScreen < PROGRESS_SCREENS && (
              <motion.div
                className="relative z-10 mt-1 flex items-center justify-between gap-2 px-4 text-lg font-medium text-neutral-100"
                initial={{ opacity: 0, filter: 'blur(8px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                transition={{ duration: 0.4, ease: 'easeOut', delay: 0.1 }}
              >
                <span className="-ml-[0.05em] shrink-0 tracking-tight">
                  {REPLAY_TITLE}
                </span>
                <span className="-mr-[0.05em] truncate tracking-tight">
                  @{username}
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 内容区域 - 带切换动画 */}
          <div className="@container-size relative min-h-0 flex-1 overflow-clip">
            <AnimatePresence mode="wait" custom={direction}>
              <ScreenContent
                key={hasStarted ? currentScreen : 'welcome'}
                screenIndex={currentScreen}
                direction={direction}
                hasStarted={hasStarted}
                onStart={handleStart}
                onNextScreen={goToNextScreen}
                onReplay={handleReplay}
                imageIds={imageIds}
                imageIdsLoaded={isLoaded}
                totalWeight={totalWeight}
                beans={beans}
                notes={notes}
              />
            </AnimatePresence>
          </div>

          {/* 底部导航区域 - 点击左右切换（仅在开始后且在进度屏幕内显示） */}
          {hasStarted && currentScreen < PROGRESS_SCREENS && (
            <div className="absolute inset-x-0 top-24 bottom-0 z-20 flex">
              {/* 左侧点击区域 - 上一屏 */}
              <button
                className="h-full w-1/3"
                onClick={goToPrevScreen}
                aria-label="上一屏"
              />
              {/* 右侧点击区域 - 下一屏 */}
              <button
                className="h-full w-2/3"
                onClick={goToNextScreen}
                aria-label="下一屏"
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
