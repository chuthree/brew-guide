import { IMAGE_FILE_ACCEPT } from '@/lib/images/imageFormat';

export function selectBrowserImage(
  source: 'camera' | 'gallery'
): Promise<File> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.hidden = true;
    input.accept = IMAGE_FILE_ACCEPT;
    if (source === 'camera') input.capture = 'environment';

    // 旧版 Safari 取消时可能没有事件。仅在用户重新操作页面后兜底，给迟到的照片留出交付时间。
    let cancelTimer: number | undefined;
    const checkCancelled = () => {
      cancelTimer ??= window.setTimeout(finish, 1500);
    };
    const cleanup = () => {
      window.clearTimeout(cancelTimer);
      document.removeEventListener('pointerdown', checkCancelled, true);
      document.removeEventListener('keydown', checkCancelled, true);
      input.remove();
    };
    const finish = () => {
      const file = input.files?.[0];
      cleanup();
      if (file) resolve(file);
      else reject(new Error('用户取消了图片选择'));
    };

    input.addEventListener('change', finish);
    input.addEventListener('cancel', finish);
    document.addEventListener('pointerdown', checkCancelled, true);
    document.addEventListener('keydown', checkCancelled, true);
    // WebKit 可能在选图期间回收未挂载的 input。
    document.body.appendChild(input);
    try {
      input.click();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
