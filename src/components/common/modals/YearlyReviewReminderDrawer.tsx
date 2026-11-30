'use client';

import { useState } from 'react';
import ActionDrawer from '@/components/common/ui/ActionDrawer';
import { REVIEW_YEAR } from '@/components/coffee-bean/List/components/StatsView/YearlyReview/constants';
import { showToast } from '@/components/common/feedback/LightToast';
import FlightTakeoffIcon from '@public/images/icons/ui/flight-takeoff.svg';

interface YearlyReviewReminderDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onGoToReview: () => void;
  onExitComplete: () => void;
}

export default function YearlyReviewReminderDrawer({
  isOpen,
  onClose,
  onGoToReview,
  onExitComplete,
}: YearlyReviewReminderDrawerProps) {
  const [confirmSkip, setConfirmSkip] = useState(false);
  const finishExit = () => {
    setConfirmSkip(false);
    onExitComplete();
  };
  const skip = () => {
    if (!confirmSkip) {
      setConfirmSkip(true);
      return;
    }
    onClose();
    showToast({ title: '好吧 QAQ' });
  };
  return (
    <ActionDrawer
      title={`${REVIEW_YEAR} 年度回顾`}
      historyId="yearly-review-reminder"
      isOpen={isOpen}
      onClose={onClose}
      onExitComplete={finishExit}
    >
      <ActionDrawer.Icon icon={FlightTakeoffIcon} />
      <ActionDrawer.Content>
        <p className="text-neutral-500 dark:text-neutral-400">
          你的{' '}
          <span className="text-neutral-800 dark:text-neutral-200">
            {REVIEW_YEAR} 年度回顾
          </span>{' '}
          已经准备好啦，快去看看这一年你喝了多少咖啡，有哪些精彩瞬间吧！
        </p>
      </ActionDrawer.Content>
      <ActionDrawer.Actions>
        <ActionDrawer.SecondaryButton onClick={skip}>
          {confirmSkip ? '真不看看嘛 QAQ' : '不看'}
        </ActionDrawer.SecondaryButton>
        <ActionDrawer.PrimaryButton onClick={onGoToReview}>
          去看看
        </ActionDrawer.PrimaryButton>
      </ActionDrawer.Actions>
    </ActionDrawer>
  );
}
