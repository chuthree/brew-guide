'use client';

import React, { useEffect, useState } from 'react';
import { loadScreenImages } from '../screenImages';
import { motion } from 'framer-motion';
import type { CoffeeBean } from '@/types/app';
import type { BrewingNote } from '@/lib/core/config';
import WelcomeScreen from './WelcomeScreen';
import IntroScreen from './IntroScreen';
import CategoryFlowScreen from './CategoryFlowScreen';
import OriginCategoryScreen from './OriginCategoryScreen';
import VarietyCategoryScreen from './VarietyCategoryScreen';
import ProcessCategoryScreen from './ProcessCategoryScreen';
import FavoriteRoasterScreen from './FavoriteRoasterScreen';
import BrewTimeScreen from './BrewTimeScreen';
import InsightScreen from './InsightScreen';
import SummaryScreen from './SummaryScreen';
import EndingScreen from './EndingScreen';
import ReportScreen from './ReportScreen';

interface ScreenContentProps {
  year: number;
  screenIndex: number;
  direction: number;
  hasStarted: boolean;
  onStart: () => void;
  onNextScreen: () => void;
  onReplay: () => void;
  imageIds: ReadonlySet<string>;
  imageIdsLoaded: boolean;
  totalWeight: number;
  beans: CoffeeBean[];
  notes: BrewingNote[];
}

/**
 * 屏幕内容组件 - 带过渡动画
 */
const ScreenContent: React.FC<ScreenContentProps> = ({
  year,
  screenIndex,
  direction,
  hasStarted,
  onStart,
  onNextScreen,
  onReplay,
  imageIds,
  imageIdsLoaded,
  totalWeight,
  beans: yearBeans,
  notes: yearNotes,
}) => {
  const [photos, setPhotos] =
    useState<Awaited<ReturnType<typeof loadScreenImages>>>();
  const usesPhotos = hasStarted && screenIndex <= 9 && screenIndex !== 3;
  useEffect(() => {
    if (!usesPhotos || !imageIdsLoaded) return;
    const controller = new AbortController();
    void loadScreenImages(
      screenIndex,
      yearBeans,
      yearNotes,
      imageIds,
      controller.signal
    ).then(result => {
      if (!controller.signal.aborted) setPhotos(result);
    });
    return () => controller.abort();
  }, [usesPhotos, screenIndex, yearBeans, yearNotes, imageIds, imageIdsLoaded]);

  const beans = photos?.beans ?? yearBeans;
  const notes = photos?.notes ?? yearNotes;
  const beanImages = photos?.beanImages ?? [];
  // 滑动变体动画
  const variants = {
    enter: (dir: number) => ({
      x: dir > 0 ? 100 : -100,
      opacity: 0,
      scale: 0.95,
    }),
    center: {
      x: 0,
      opacity: 1,
      scale: 1,
    },
    exit: (dir: number) => ({
      x: dir > 0 ? -100 : 100,
      opacity: 0,
      scale: 0.95,
    }),
  };

  // 根据屏幕索引渲染不同内容
  const renderContent = () => {
    // 如果还没开始，显示欢迎屏幕
    if (!hasStarted && screenIndex === 0) {
      if (!beans.length && !notes.length) {
        return (
          <div className="flex h-full items-center justify-center px-8 text-center text-white">
            还没有 {year} 年的咖啡豆或冲煮记录
          </div>
        );
      }
      return <WelcomeScreen year={year} onComplete={onStart} />;
    }

    if (usesPhotos && !photos) {
      return (
        <div role="status" className="sr-only">
          正在准备图片…
        </div>
      );
    }

    switch (screenIndex) {
      case 0:
        return (
          <IntroScreen
            year={year}
            beanImages={beanImages}
            totalWeight={totalWeight}
            beans={beans}
            onComplete={onNextScreen}
          />
        );
      case 1:
        return (
          <FavoriteRoasterScreen beans={beans} onComplete={onNextScreen} />
        );
      case 2:
        return (
          <CategoryFlowScreen
            beanImages={beanImages}
            totalWeight={totalWeight}
            beans={beans}
            onComplete={onNextScreen}
          />
        );
      case 3:
        return (
          <InsightScreen
            beanImages={beanImages}
            totalWeight={totalWeight}
            beans={beans}
            onComplete={onNextScreen}
          />
        );
      case 4:
        return (
          <OriginCategoryScreen
            beanImages={beanImages}
            totalWeight={totalWeight}
            beans={beans}
            onComplete={onNextScreen}
          />
        );
      case 5:
        return (
          <VarietyCategoryScreen
            beanImages={beanImages}
            totalWeight={totalWeight}
            beans={beans}
            onComplete={onNextScreen}
          />
        );
      case 6:
        return (
          <ProcessCategoryScreen
            beanImages={beanImages}
            totalWeight={totalWeight}
            beans={beans}
            onComplete={onNextScreen}
          />
        );
      case 7:
        return (
          <BrewTimeScreen
            notes={notes}
            beans={beans}
            beanImages={beanImages}
            type="earliest"
            onComplete={onNextScreen}
          />
        );
      case 8:
        return (
          <BrewTimeScreen
            notes={notes}
            beans={beans}
            beanImages={beanImages}
            type="latest"
            onComplete={onNextScreen}
          />
        );
      case 9:
        return (
          <SummaryScreen year={year} beans={beans} onComplete={onNextScreen} />
        );
      case 10:
        return (
          <EndingScreen onReplay={onReplay} onGenerateReport={onNextScreen} />
        );
      case 11:
        return (
          <ReportScreen
            year={year}
            beans={beans}
            notes={notes}
            onReplay={onReplay}
          />
        );
      default:
        return (
          <div className="flex h-full items-center justify-center">
            <span className="text-2xl font-bold text-white/80">
              第 {screenIndex + 1} 页
            </span>
          </div>
        );
    }
  };

  return (
    <motion.div
      className="absolute inset-0 pt-24"
      custom={direction}
      variants={variants}
      initial="enter"
      animate="center"
      exit="exit"
      transition={{
        x: { type: 'spring', stiffness: 300, damping: 30 },
        opacity: { duration: 0.3 },
        scale: { duration: 0.3 },
      }}
    >
      {renderContent()}
    </motion.div>
  );
};

export default ScreenContent;
