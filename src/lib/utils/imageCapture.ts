import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { FilePicker, type PickedFile } from '@capawesome/capacitor-file-picker';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { selectBrowserImage } from './selectBrowserImage';
import { validateImageFileSize } from '@/lib/images/imageProcessing';

export function shouldUseNativeGalleryPicker() {
  return Capacitor.isNativePlatform();
}

export function isImageSelectionCancelled(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);

  return /cancel|cancelled|canceled|用户取消|未选择/i.test(message);
}

export function fileDataToBlob(data: string | Blob, mimeType: string) {
  if (typeof data !== 'string') {
    return data.type ? data : new Blob([data], { type: mimeType });
  }

  const base64 = data.includes(',') ? data.split(',').pop() || '' : data;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

async function galleryPhotoToFile(
  photo: PickedFile,
  maxFileSizeBytes?: number
) {
  if (!photo.path) throw new Error('无法读取所选图片');
  validateImageFileSize(photo.size, maxFileSizeBytes);

  const { data } = await Filesystem.readFile({ path: photo.path });
  return new File([fileDataToBlob(data, photo.mimeType)], photo.name, {
    type: photo.mimeType,
    lastModified: photo.modifiedAt,
  });
}

export async function pickNativeGalleryImageFiles({
  limit,
  maxFileSizeBytes,
}: {
  limit: number;
  maxFileSizeBytes?: number;
}) {
  const pickerLimit =
    Capacitor.getPlatform() === 'android' && limit > 1 ? 0 : limit;
  const { files: selected } = await FilePicker.pickImages({
    limit: pickerLimit,
    skipTranscoding: true,
  });
  const files: File[] = [];
  const errors: string[] = [];
  for (const photo of selected) {
    if (files.length >= limit) {
      errors.push(`最多选择 ${limit} 张图片`);
      break;
    }
    try {
      files.push(await galleryPhotoToFile(photo, maxFileSizeBytes));
    } catch (error) {
      errors.push(
        `${photo.name}：${error instanceof Error ? error.message : '图片读取失败'}`
      );
    }
  }
  return { files, errors };
}

export async function captureImage(
  source: 'camera' | 'gallery'
): Promise<File> {
  if (!Capacitor.isNativePlatform()) return selectBrowserImage(source);
  if (source === 'gallery') {
    const { files, errors } = await pickNativeGalleryImageFiles({ limit: 1 });
    if (!files.length) throw new Error(errors[0] || '未选择图片');
    return files[0];
  }

  // 豆图、笔记使用系统相机，取消或失败时不再启动第二个选择器。
  const image = await Camera.getPhoto({
    source: CameraSource.Camera,
    resultType: CameraResultType.Uri,
    quality: 90,
    allowEditing: false,
  }).catch((error: unknown) => {
    if (isImageSelectionCancelled(error)) throw error;
    throw new Error('系统相机不可用，请检查相机权限或从相册选择图片', {
      cause: error,
    });
  });
  if (!image.path) throw new Error('无法读取拍摄的图片');
  const { data } = await Filesystem.readFile({ path: image.path }).catch(
    (error: unknown) => {
      throw new Error('无法读取拍摄的图片，请重新拍照', { cause: error });
    }
  );
  const type = `image/${image.format}`;
  return new File([fileDataToBlob(data, type)], `image.${image.format}`, {
    type,
  });
}
