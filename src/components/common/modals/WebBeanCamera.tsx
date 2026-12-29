'use client';

import React, {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { motion } from 'framer-motion';
import { Flashlight, FlashlightOff } from 'lucide-react';
import BeanCameraLayout, { type BeanCameraProps } from './BeanCameraLayout';
import { showToast } from '@/components/common/feedback/LightToast';
import CornerBorder from './CornerBorder';

type CameraStatus = 'starting' | 'ready';
type CameraCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: { min?: number; max?: number };
};
type CameraConstraints = MediaTrackConstraintSet & {
  torch?: boolean;
  zoom?: number;
};
type CameraZoomRange = {
  min: number;
  max: number;
};

const CAMERA_PHOTO_TYPE = 'image/jpeg';
const CAMERA_BASE_ZOOM = 1;
const DEFAULT_CAMERA_ZOOM_RANGE: CameraZoomRange = {
  min: CAMERA_BASE_ZOOM,
  max: 3,
};

function clampZoom(value: number, range: CameraZoomRange) {
  return Math.min(range.max, Math.max(range.min, value));
}

function getPointerDistance(
  first: { x: number; y: number },
  second: { x: number; y: number }
) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function createCameraPhotoFile(canvas: HTMLCanvasElement): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => {
        if (!blob) {
          reject(new Error('拍照失败，请重试'));
          return;
        }

        resolve(
          new File([blob], `bean-camera-${Date.now()}.jpg`, {
            type: CAMERA_PHOTO_TYPE,
            lastModified: Date.now(),
          })
        );
      },
      CAMERA_PHOTO_TYPE,
      0.92
    );
  });
}

export default function WebBeanCamera({
  onCapture,
  onFallback,
  ...layout
}: BeanCameraProps & { onFallback?: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const handleFallback = useEffectEvent(() => {
    onFallback?.();
  });
  const activeCameraPointersRef = useRef(
    new Map<number, { x: number; y: number }>()
  );
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
  } | null>(null);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('starting');
  const [isTorchSupported, setIsTorchSupported] = useState(false);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [isHardwareZoomSupported, setIsHardwareZoomSupported] = useState(false);
  const [cameraZoomRange, setCameraZoomRange] = useState<CameraZoomRange>(
    DEFAULT_CAMERA_ZOOM_RANGE
  );
  const [cameraZoom, setCameraZoom] = useState(1);
  const [showZoomIndicator, setShowZoomIndicator] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let disposed = false;
    let failed = false;
    let pausedByHide = false;
    let session = 0;
    let timeout: number | undefined;
    let frame: number | undefined;

    const releaseStream = () => {
      session += 1;
      window.clearTimeout(timeout);
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
        frame = undefined;
      }
      cameraStreamRef.current?.getTracks().forEach(track => track.stop());
      cameraStreamRef.current = null;
      video.srcObject = null;
    };

    const fail = (forSession: number) => {
      if (disposed || session !== forSession) return;
      failed = true;
      releaseStream();
      handleFallback();
    };

    async function start(targetVideo: HTMLVideoElement) {
      const currentSession = session + 1;
      session = currentSession;
      failed = false;
      setCameraStatus('starting');
      timeout = window.setTimeout(() => fail(currentSession), 5000);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (disposed || session !== currentSession) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }

        cameraStreamRef.current = stream;
        const [videoTrack] = stream.getVideoTracks();
        if (!videoTrack || videoTrack.readyState === 'ended') {
          return fail(currentSession);
        }
        videoTrack.onended = () => fail(currentSession);
        targetVideo.srcObject = stream;
        await targetVideo.play();
        if (disposed || session !== currentSession) return;

        // 播放已启动时，首帧仍可能尚未送达。
        const waitForFrame = () => {
          if (disposed || session !== currentSession) return;
          if (
            videoTrack.muted ||
            !targetVideo.videoWidth ||
            !targetVideo.videoHeight ||
            targetVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
          ) {
            frame = window.requestAnimationFrame(waitForFrame);
            return;
          }
          window.clearTimeout(timeout);
          setCameraStatus('ready');
        };
        waitForFrame();

        const capabilities =
          videoTrack.getCapabilities?.() as CameraCapabilities;
        setIsTorchSupported(Boolean(capabilities?.torch));
        const zoom = capabilities?.zoom;
        if (zoom?.max && zoom.max > 1) {
          const range = {
            min: Math.max(CAMERA_BASE_ZOOM, zoom.min ?? CAMERA_BASE_ZOOM),
            max: Math.min(zoom.max, 5),
          };
          setIsHardwareZoomSupported(true);
          setCameraZoomRange(range);
          setCameraZoom(range.min);
          void videoTrack
            .applyConstraints({
              advanced: [{ zoom: range.min } as CameraConstraints],
            })
            .catch(() => setIsHardwareZoomSupported(false));
        }
      } catch {
        fail(currentSession);
      }
    }

    const handleVisibilityChange = () => {
      if (disposed || failed) return;
      if (document.hidden) {
        pausedByHide = true;
        releaseStream();
      } else if (pausedByHide) {
        pausedByHide = false;
        void start(video);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    void start(video);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      releaseStream();
    };
  }, []);

  const handleToggleTorch = useCallback(async () => {
    if (!isTorchSupported) return;

    const [videoTrack] = cameraStreamRef.current?.getVideoTracks() || [];
    if (!videoTrack) return;

    const nextTorchState = !isTorchOn;

    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: nextTorchState } as CameraConstraints],
      });
      setIsTorchOn(nextTorchState);
    } catch (_error) {
      setIsTorchSupported(false);
      setIsTorchOn(false);
      showToast({ type: 'error', title: '当前设备无法控制闪光灯' });
    }
  }, [isTorchOn, isTorchSupported]);

  const applyCameraZoom = useCallback(
    (value: number) => {
      const nextZoom = Number(clampZoom(value, cameraZoomRange).toFixed(2));

      setCameraZoom(nextZoom);
      setShowZoomIndicator(nextZoom > cameraZoomRange.min + 0.01);

      if (!isHardwareZoomSupported) return;

      const [videoTrack] = cameraStreamRef.current?.getVideoTracks() || [];
      if (!videoTrack) return;

      void videoTrack
        .applyConstraints({
          advanced: [{ zoom: nextZoom } as CameraConstraints],
        })
        .catch(() => {
          setIsHardwareZoomSupported(false);
        });
    },
    [cameraZoomRange, isHardwareZoomSupported]
  );

  const handleCameraPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (cameraStatus !== 'ready') return;
      if (event.target instanceof Element && event.target.closest('button')) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      activeCameraPointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });

      const pointers = Array.from(activeCameraPointersRef.current.values());
      if (pointers.length === 2) {
        pinchStartRef.current = {
          distance: getPointerDistance(pointers[0], pointers[1]),
          zoom: cameraZoom,
        };
      }
    },
    [cameraStatus, cameraZoom]
  );

  const handleCameraPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!activeCameraPointersRef.current.has(event.pointerId)) return;

      event.preventDefault();
      event.stopPropagation();
      activeCameraPointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });

      const pinchStart = pinchStartRef.current;
      const pointers = Array.from(activeCameraPointersRef.current.values());
      if (!pinchStart || pointers.length < 2 || pinchStart.distance <= 0) {
        return;
      }

      const distance = getPointerDistance(pointers[0], pointers[1]);
      applyCameraZoom((pinchStart.zoom * distance) / pinchStart.distance);
    },
    [applyCameraZoom]
  );

  const handleCameraPointerEnd = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      activeCameraPointersRef.current.delete(event.pointerId);

      if (activeCameraPointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }
    },
    []
  );

  const captureCameraPhotoFile = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error('相机画面还未准备好');
    }

    const captureZoom = isHardwareZoomSupported ? 1 : cameraZoom;
    const outputSize = Math.min(video.videoWidth, video.videoHeight);
    const sourceSize = Math.max(1, Math.floor(outputSize / captureZoom));
    const sourceX = Math.floor((video.videoWidth - sourceSize) / 2);
    const sourceY = Math.floor((video.videoHeight - sourceSize) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = outputSize;
    canvas.height = outputSize;

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('无法创建拍照画布');
    }

    context.drawImage(
      video,
      sourceX,
      sourceY,
      sourceSize,
      sourceSize,
      0,
      0,
      outputSize,
      outputSize
    );

    return createCameraPhotoFile(canvas);
  }, [cameraZoom, isHardwareZoomSupported]);

  const handleCapture = useCallback(() => {
    onCapture(captureCameraPhotoFile);
  }, [captureCameraPhotoFile, onCapture]);

  const viewfinder = (
    <div
      data-vaul-no-drag
      className="relative aspect-square w-full touch-none overflow-hidden rounded-3xl bg-neutral-950 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]"
      onPointerDown={handleCameraPointerDown}
      onPointerMove={handleCameraPointerMove}
      onPointerUp={handleCameraPointerEnd}
      onPointerCancel={handleCameraPointerEnd}
    >
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="h-full w-full object-cover"
        style={{
          transform: isHardwareZoomSupported
            ? undefined
            : `scale(${cameraZoom})`,
        }}
      />

      {cameraStatus === 'starting' && (
        <div className="pointer-events-none absolute inset-4 opacity-25">
          <CornerBorder position="top-left" />
          <CornerBorder position="top-right" />
          <CornerBorder position="bottom-left" />
          <CornerBorder position="bottom-right" />
        </div>
      )}

      {cameraStatus === 'ready' && (
        <>
          <div className="pointer-events-none absolute inset-4">
            <CornerBorder position="top-left" />
            {!isTorchSupported && <CornerBorder position="top-right" />}
            <CornerBorder position="bottom-left" />
            <CornerBorder position="bottom-right" />
          </div>

          {isTorchSupported && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={handleToggleTorch}
              aria-label={isTorchOn ? '关闭闪光灯' : '打开闪光灯'}
              aria-pressed={isTorchOn}
              className={`absolute top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition-colors ${
                isTorchOn
                  ? 'bg-white text-neutral-900'
                  : 'bg-black/45 text-white'
              }`}
            >
              {isTorchOn ? (
                <FlashlightOff className="h-5 w-5" strokeWidth={2.25} />
              ) : (
                <Flashlight className="h-5 w-5" strokeWidth={2.25} />
              )}
            </motion.button>
          )}

          {showZoomIndicator && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 text-xs font-medium text-white tabular-nums">
              {cameraZoom.toFixed(1)}x
            </div>
          )}
        </>
      )}
    </div>
  );
  return (
    <BeanCameraLayout
      {...layout}
      viewfinder={viewfinder}
      handleCapture={cameraStatus === 'ready' ? handleCapture : undefined}
    />
  );
}
