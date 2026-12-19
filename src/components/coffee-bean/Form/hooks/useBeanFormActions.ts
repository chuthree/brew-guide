import { useLayoutEffect, useRef, useState } from 'react';
import {
  captureImage,
  isImageSelectionCancelled,
} from '@/lib/utils/imageCapture';
import {
  processImageFile,
  type ImageProcessingOptions,
} from '@/lib/images/imageProcessing';
import type { CoffeeBeanImageSide } from '@/lib/data/contracts';
import type { CoffeeBean } from '@/types/app';

export function useBeanFormActions(
  session: Partial<CoffeeBean> | undefined,
  compression: ImageProcessingOptions['compression'],
  applyImage: (patch: Pick<CoffeeBean, 'image' | 'backImage'>) => void
) {
  const [busy, setBusy] = useState<'image' | 'save' | null>(null);
  const active = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    return () => {
      if (active.current) setBusy(null);
      active.current = null;
    };
  }, [session]);

  const run = async (
    action: 'image' | 'save',
    work: (token: symbol) => Promise<void>
  ) => {
    if (busy || active.current) return;
    const token = Symbol();
    active.current = token;
    setBusy(action);
    try {
      await work(token);
    } finally {
      if (active.current === token) {
        active.current = null;
        setBusy(null);
      }
    }
  };

  const selectImage = (
    source: 'camera' | 'gallery',
    side: CoffeeBeanImageSide
  ) =>
    run('image', async token => {
      try {
        const file = await captureImage(source);
        if (active.current !== token) return;
        const image = await processImageFile(file, { compression });
        if (active.current === token) {
          applyImage(side === 'back' ? { backImage: image } : { image });
        }
      } catch (error) {
        if (active.current === token && !isImageSelectionCancelled(error)) {
          alert(
            error instanceof Error ? error.message : '图片处理失败，请重试'
          );
        }
      }
    });

  return {
    busy,
    selectImage,
    save: (submit: () => Promise<void>) => run('save', submit),
  };
}

export type BeanFormActions = ReturnType<typeof useBeanFormActions>;
