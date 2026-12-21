import { registerPlugin } from '@capacitor/core';
import { useIsPresent } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RECOGNITION_MAX_EDGE } from '@/lib/images/imagePolicy';
import { cn } from '@/lib/utils/classNameUtils';
import { fileDataToBlob } from '@/lib/utils/imageCapture';
import BeanCameraLayout, { type BeanCameraProps } from './BeanCameraLayout';

interface PreviewFrame {
  x: number;
  y: number;
  size: number;
  viewportWidth: number;
}

interface BeanCameraPlugin {
  start(options: PreviewFrame): Promise<void>;
  layout(options: PreviewFrame): Promise<void>;
  capture(options: { maxEdge: number }): Promise<{ jpeg: string }>;
  stop(): Promise<void>;
}

const camera = registerPlugin<BeanCameraPlugin>('BrewGuideBeanCamera');

async function takePhoto() {
  const { jpeg } = await camera.capture({ maxEdge: RECOGNITION_MAX_EDGE });
  const blob = fileDataToBlob(jpeg, 'image/jpeg');
  return new File([blob], `bean-camera-${Date.now()}.jpg`, {
    type: blob.type,
  });
}

export default function NativeBeanCamera({
  onCapture,
  ...layout
}: BeanCameraProps) {
  const host = useRef<HTMLDivElement>(null);
  const isPresent = useIsPresent();
  const [status, setStatus] = useState<'starting' | 'ready' | 'failed'>(
    'starting'
  );

  useEffect(() => {
    const element = host.current;
    if (!element || !isPresent) return;
    let disposed = false;
    let last: PreviewFrame | undefined;
    let frame: number;

    function stop() {
      disposed = true;
      cancelAnimationFrame(frame);
      if (last)
        void camera.stop().catch(error => console.warn('关闭相机失败', error));
      last = undefined;
    }

    // 抽屉用 transform 过渡，ResizeObserver 捕捉不到位移。仅在位置变化时同步原生视图。
    function position() {
      if (disposed) return;
      const rect = element!.getBoundingClientRect();
      const ratio = window.devicePixelRatio;
      const x = Math.round(rect.x * ratio);
      const y = Math.round(rect.y * ratio);
      const size = Math.round(rect.width * ratio);
      const viewportWidth = Math.round(
        (window.visualViewport?.width || window.innerWidth) * ratio
      );
      if (
        size &&
        (!last ||
          x !== last.x ||
          y !== last.y ||
          size !== last.size ||
          viewportWidth !== last.viewportWidth)
      ) {
        const start = !last;
        last = { x, y, size, viewportWidth };
        const request = start ? camera.start(last) : camera.layout(last);
        void request
          .then(() => {
            if (start && !disposed) setStatus('ready');
          })
          .catch(() => {
            if (disposed) return;
            stop();
            setStatus('failed');
          });
      }
      frame = requestAnimationFrame(position);
    }
    position();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [isPresent]);

  const handleCapture = useCallback(() => onCapture(takePhoto), [onCapture]);
  const ready = status === 'ready';
  return (
    <BeanCameraLayout
      {...layout}
      handleCapture={ready ? handleCapture : undefined}
      viewfinder={
        <div
          ref={host}
          data-vaul-no-drag
          className={cn(
            'relative grid aspect-square w-full touch-none place-items-center overflow-hidden rounded-3xl',
            !ready && 'bg-neutral-950'
          )}
        >
          {status === 'failed' && (
            <p className="p-6 text-center text-sm text-white">
              无法启动相机，请检查相机权限后重试。
            </p>
          )}
        </div>
      }
    />
  );
}
