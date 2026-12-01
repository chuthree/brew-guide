'use client';

import { lazy, Suspense, useCallback, useId, useState } from 'react';
import { Drawer } from 'vaul';
import {
  type AnimationDefinition,
  motion,
  useReducedMotion,
} from 'framer-motion';
import { useThemeColor } from '@/lib/hooks/useThemeColor';
import { useModalHistory } from '@/lib/hooks/useModalHistory';

const YearlyReviewStory = lazy(() => import('./YearlyReviewStory'));

function ReviewOpening({
  year,
  onClose,
}: {
  year: number;
  onClose: () => void;
}) {
  const [prepared, setPrepared] = useState(false);
  const [entered, setEntered] = useState(false);
  const reduceMotion = useReducedMotion();
  const markPrepared = useCallback(() => setPrepared(true), []);
  const finishLoading = useCallback((stage: AnimationDefinition) => {
    if (stage === 'complete') setEntered(true);
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <YearlyReviewStory
          year={year}
          showWelcome={entered}
          onReady={markPrepared}
          onClose={onClose}
        />
      </Suspense>
      {!entered && (
        <div className="absolute inset-0 grid place-items-center bg-white dark:bg-neutral-900">
          <button
            type="button"
            className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-4 focus-visible:right-4"
            onClick={onClose}
          >
            关闭年度回顾
          </button>
          <div
            role="progressbar"
            aria-label="正在准备年度回顾"
            className="h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700"
          >
            <motion.div
              className="h-full origin-left rounded-full bg-neutral-800 dark:bg-neutral-200"
              initial={{ scaleX: 0 }}
              animate={prepared ? 'complete' : 'loading'}
              variants={{ loading: { scaleX: 0.72 }, complete: { scaleX: 1 } }}
              transition={{
                duration: reduceMotion ? 0 : prepared ? 0.24 : 0.8,
                ease: 'easeOut',
              }}
              onAnimationComplete={finishLoading}
            />
          </div>
        </div>
      )}
    </>
  );
}

export default function YearlyReviewDrawer({
  year,
  isOpen,
  onClose,
}: {
  year: number;
  isOpen: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const overlayRef = useThemeColor({ useOverlay: true, enabled: isOpen });
  useModalHistory({ id, isOpen, onClose });
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) onClose();
    },
    [onClose]
  );
  return (
    <Drawer.Root
      open={isOpen}
      onOpenChange={handleOpenChange}
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay
          ref={overlayRef}
          className="fixed! inset-0 z-50 bg-black/50"
          style={{ position: 'fixed' }}
        />
        <Drawer.Content
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-w-md flex-col overflow-clip rounded-t-3xl bg-white outline-none md:max-h-[50rem] dark:bg-neutral-900"
          style={{
            height:
              'calc(100% - max(var(--safe-area-top, 0px), env(safe-area-inset-top, 0px) + 24px))',
          }}
          aria-describedby={undefined}
        >
          <Drawer.Title className="sr-only">{year} 年度回顾</Drawer.Title>
          {isOpen && <ReviewOpening year={year} onClose={onClose} />}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
