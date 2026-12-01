'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { motion } from 'framer-motion';
import { Storage } from '@/lib/core/storage';
import { REPLAY_TITLE, REVIEW_YEAR } from './constants';
import { useYearlyReviewAvailable } from './availability';
import ReviewGradient from './ReviewGradient';
import YearlyReviewDrawer from './YearlyReviewDrawer';

const PREVIEW_CARD_COLORS = ['#00B894', '#55EFC4', '#00CEC9', '#81ECEC'];

interface YearlyReviewBannerProps {
  selectedDate: string | null;
  className?: string;
}

const YearlyReviewBanner: React.FC<YearlyReviewBannerProps> = ({
  selectedDate,
  className = '',
}) => {
  const reviewAvailable = useYearlyReviewAvailable();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [cardVisible, setCardVisible] = useState(false);
  const dismissKey = `yearlyReviewPreviewDismissed-${REVIEW_YEAR}`;

  useEffect(() => {
    Storage.get(dismissKey)
      .then(value => setCardVisible(value !== 'true'))
      .catch(() => setCardVisible(true));
  }, [dismissKey]);

  const openReview = useCallback(() => setReviewOpen(true), []);
  const closeReview = useCallback(() => setReviewOpen(false), []);
  const dismissCard = useCallback(() => {
    setCardVisible(false);
    void Storage.set(dismissKey, 'true').catch(() => setCardVisible(true));
  }, [dismissKey]);

  if (!reviewAvailable) return null;

  return (
    <>
      {!selectedDate && cardVisible && (
        <motion.div
          className={`relative isolate overflow-hidden rounded-md bg-[#00CEC9] text-white shadow ${className}`}
          whileTap={{ scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 400, damping: 25 }}
        >
          <ReviewGradient colors={PREVIEW_CARD_COLORS} speed={0.6} />
          <button
            type="button"
            onClick={openReview}
            aria-label={`查看 ${REVIEW_YEAR} 年度回顾`}
            className="relative z-1 h-[72px] w-full cursor-pointer px-4 text-left text-xl font-bold tracking-tight"
          >
            {REPLAY_TITLE}
          </button>
          <motion.button
            type="button"
            onClick={dismissCard}
            aria-label="收起年度回顾入口"
            className="absolute top-2 right-2 z-2 flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-white/70 backdrop-blur-sm transition-colors hover:bg-white/25 hover:text-white"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
          >
            <X size={12} />
          </motion.button>
        </motion.div>
      )}
      {reviewOpen && <YearlyReviewDrawer isOpen onClose={closeReview} />}
    </>
  );
};

export default YearlyReviewBanner;
