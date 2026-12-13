import ActionDrawer from '@/components/common/ui/ActionDrawer';

export interface BeanCameraProps {
  photoCount: number;
  canCapture: boolean;
  busy: boolean;
  onCapture: (takePhoto: () => Promise<File>) => void;
  onCancel: () => void;
  onRecognize: () => void;
  children: React.ReactNode;
}

export default function BeanCameraLayout({
  photoCount,
  canCapture,
  busy,
  onCancel,
  onRecognize,
  children,
  viewfinder,
  handleCapture,
  label = '拍照',
}: Omit<BeanCameraProps, 'onCapture'> & {
  viewfinder: React.ReactNode;
  handleCapture?: () => void;
  label?: string;
}) {
  const hasSecondCameraAction = photoCount > 0;
  const cameraActionClass =
    'min-w-0 flex-1 px-3 py-3 focus-visible:outline-offset-[-3px] disabled:opacity-40';
  return (
    <>
      <div className="mb-4">{viewfinder}</div>
      <div className="relative mb-5 h-16">
        <div
          className={`absolute inset-0 flex items-center transition-opacity duration-200 ease-out ${
            photoCount > 0 ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          <p className="w-full text-sm leading-6 text-neutral-500 dark:text-neutral-400">
            将
            <span className="text-neutral-800 dark:text-neutral-200">
              咖啡豆包装
            </span>
            放入取景框后拍照；画面发灰时，轻拭镜头会更容易识别。
          </p>
        </div>

        <div
          className={`absolute inset-0 flex items-center justify-center transition-opacity duration-200 ease-out ${
            photoCount > 0 ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <div className="flex max-w-full items-center justify-center gap-2 px-1">
            {children}
          </div>
        </div>
      </div>

      <ActionDrawer.Actions>
        <ActionDrawer.SecondaryButton onClick={onCancel} disabled={busy}>
          取消
        </ActionDrawer.SecondaryButton>
        <div
          role="group"
          aria-label="相机操作"
          className={`flex overflow-hidden rounded-full bg-neutral-100 text-sm font-medium text-neutral-800 dark:bg-neutral-800 dark:text-white ${hasSecondCameraAction ? 'flex-[1.45]' : 'flex-1'}`}
        >
          <button
            type="button"
            className={cameraActionClass}
            onClick={handleCapture}
            disabled={busy || !canCapture || !handleCapture}
          >
            {label}
          </button>
          {hasSecondCameraAction && (
            <>
              <span
                aria-hidden="true"
                className="my-3 w-px bg-neutral-300 dark:bg-neutral-700"
              />
              <button
                type="button"
                className={cameraActionClass}
                onClick={onRecognize}
                disabled={busy}
              >
                入库
              </button>
            </>
          )}
        </div>
      </ActionDrawer.Actions>
    </>
  );
}
