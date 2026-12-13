import { IMAGE_FILE_ACCEPT } from '@/lib/images/imageFormat';

export function selectBrowserImage(
  source: 'camera' | 'gallery'
): Promise<File> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_FILE_ACCEPT;
    if (source === 'camera') input.capture = 'environment';

    input.oncancel = () => reject(new Error('用户取消了图片选择'));
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) resolve(file);
      else reject(new Error('未选择图片'));
    };
    input.click();
  });
}
