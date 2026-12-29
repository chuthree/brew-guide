// @vitest-environment jsdom
import { act, type PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { Camera } from '@capacitor/camera';
import { showToast } from '@/components/common/feedback/LightToast';
import { recognizeBeanImage } from '@/lib/api/beanRecognition';
import BeanImportModal from './BeanImportModal';

const native = vi.hoisted(() => ({
  start: vi.fn(async () => {}),
  layout: vi.fn(async () => {}),
  capture: vi.fn(async () => ({ jpeg: '/9j/' })),
  stop: vi.fn(async () => {}),
}));
vi.mock('@capacitor/core', async importOriginal => {
  const core = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...core,
    registerPlugin: (name: string) =>
      name === 'BrewGuideBeanCamera' ? native : core.registerPlugin(name),
    Capacitor: {
      getPlatform: vi.fn(),
      isNativePlatform: vi.fn(() => Capacitor.getPlatform() !== 'web'),
      isPluginAvailable: vi.fn(() => Capacitor.getPlatform() !== 'web'),
    },
  };
});
vi.mock('@capacitor/camera', async importOriginal => ({
  ...(await importOriginal<typeof import('@capacitor/camera')>()),
  Camera: { getPhoto: vi.fn() },
}));
vi.mock('@/lib/api/beanRecognition', () => ({
  recognizeBeanImage: vi.fn(),
  buildBeanRecognitionPrompt: () => '',
  DEFAULT_BEAN_RECOGNITION_API_BASE_URL: '',
  DEFAULT_BEAN_RECOGNITION_PROMPT: '',
}));
vi.mock('@/lib/images/imageProcessing', () => ({
  processImageFile: async () => 'data:image/jpeg;base64,/9j/',
  BEAN_IMAGE_COMPRESSION_OPTIONS: {},
}));
vi.mock('@/lib/hooks/useCopy', () => ({ useCopy: () => ({}) }));
vi.mock('@/lib/hooks/useModalHistory', () => ({ useModalHistory: vi.fn() }));
vi.mock('@/components/common/feedback/LightToast', () => ({
  showToast: vi.fn(),
}));
vi.mock('@/components/common/feedback/CopyFailureDrawer', () => ({
  default: () => null,
}));
vi.mock('@public/images/icons/ui/add-circle.svg', () => ({
  default: () => null,
}));
vi.mock('@public/images/icons/ui/add-box.svg', () => ({ default: () => null }));
vi.mock('@/components/common/ui/ActionDrawer', () => {
  const Content = ({ children }: PropsWithChildren) => <>{children}</>;
  return {
    default: Object.assign(Content, {
      Content,
      Switcher: Content,
      Actions: Content,
      SecondaryButton: 'button',
    }),
  };
});

const getUserMedia = vi.fn();
const onImport = vi.fn();
const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;

function button(label: string) {
  return Array.from(container.querySelectorAll('button')).find(
    b => b.textContent === label
  )!;
}

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  let photoId = 0;
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => `blob:photo-${++photoId}`),
      revokeObjectURL: vi.fn(),
    })
  );
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
  vi.mocked(Capacitor.getPlatform).mockReturnValue('android');
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(24, 382.46, 363.43, 363.43)
  );
  root = createRoot(container);
  await act(async () =>
    root.render(
      <BeanImportModal showForm onImport={onImport} onClose={vi.fn()} />
    )
  );
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each(['android', 'ios'])(
  'keeps the original drawer and takes five photos using one embedded preview on %s',
  async platform => {
    vi.mocked(Capacitor.getPlatform).mockReturnValue(platform);
    vi.stubGlobal('devicePixelRatio', 2.625);
    vi.stubGlobal('visualViewport', { width: 1080 / 2.625 });
    await act(async () => button('拍照识别咖啡豆').click());
    expect(native.start).toHaveBeenCalledWith({
      x: 63,
      y: 1004,
      size: 954,
      viewportWidth: 1080,
    });
    expect(native.capture).not.toHaveBeenCalled();
    expect(container.textContent).toContain('咖啡豆包装');
    expect(button('入库')).toBeUndefined();
    for (let i = 0; i < 5; i++) await act(async () => button('拍照').click());
    expect(native.capture).toHaveBeenCalledTimes(5);
    expect(native.start).toHaveBeenCalledOnce();
    expect(button('拍照').disabled).toBe(true);
    expect(container.querySelectorAll('img')).toHaveLength(5);
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="移除照片"]')!
        .click()
    );
    expect(button('拍照').disabled).toBe(false);
    vi.mocked(recognizeBeanImage).mockResolvedValue({ name: '咖啡豆' });
    await act(async () => button('入库').click());
    expect(recognizeBeanImage).toHaveBeenCalledTimes(4);
    expect(onImport).toHaveBeenCalledOnce();
    expect(native.stop).toHaveBeenCalledOnce();
    expect(Camera.getPhoto).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(HTMLInputElement.prototype.click).not.toHaveBeenCalled();
  }
);

it.each([
  { result: { name: 'A' }, reviewBeforeSave: true },
  { result: [{ name: 'A' }, { name: 'B' }], reviewBeforeSave: false },
])(
  'routes one photo with reviewBeforeSave=$reviewBeforeSave',
  async ({ result, reviewBeforeSave }) => {
    await act(async () => button('拍照识别咖啡豆').click());
    await act(async () => button('拍照').click());
    vi.mocked(recognizeBeanImage).mockResolvedValue(result);
    await act(async () => button('入库').click());
    expect(onImport).toHaveBeenCalledOnce();
    const [data, options] = onImport.mock.calls[0];
    expect(options).toEqual({
      reviewBeforeSave,
      recognitionImage: reviewBeforeSave
        ? 'data:image/jpeg;base64,/9j/'
        : undefined,
    });
    expect(JSON.parse(data)).toMatchObject(
      Array.isArray(result) ? result : [result]
    );
  }
);

it('reviews a single bean when only one gallery photo passes validation', async () => {
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
  const photo = new File([new Uint8Array([255, 216, 255])], 'bean.jpg', {
    type: 'image/jpeg',
  });
  const invalid = new File(['invalid'], 'bad.jpg', { type: 'image/jpeg' });
  Object.defineProperty(input, 'files', { value: [photo, invalid] });
  vi.mocked(recognizeBeanImage).mockResolvedValue({ name: 'A' });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(onImport).toHaveBeenCalledOnce();
  expect(onImport.mock.calls[0][1].reviewBeforeSave).toBe(true);
});

it('imports the successful photo and reports a partial batch failure', async () => {
  await act(async () => button('拍照识别咖啡豆').click());
  await act(async () => button('拍照').click());
  await act(async () => button('拍照').click());
  vi.mocked(recognizeBeanImage)
    .mockRejectedValueOnce(new Error('识别失败'))
    .mockResolvedValueOnce({ name: '保留这张' });
  await act(async () => button('入库').click());
  expect(onImport.mock.calls[0][1].reviewBeforeSave).toBe(false);
  expect(JSON.parse(onImport.mock.calls[0][0])).toMatchObject([
    { name: '保留这张' },
  ]);
  expect(showToast).toHaveBeenCalledWith({
    type: 'info',
    title: '成功识别 1 张，1 张失败',
  });
});

it('stays in the drawer when permission is denied and lets the user reopen it', async () => {
  native.start.mockRejectedValueOnce(new Error('Permission denied'));
  await act(async () => button('拍照识别咖啡豆').click());
  expect(button('拍照').disabled).toBe(true);
  expect(container.textContent).toContain('相机权限');
  await act(async () => button('取消').click());
  await act(async () => button('拍照识别咖啡豆').click());
  expect(button('拍照').disabled).toBe(false);
  native.capture.mockRejectedValueOnce(new Error('拍照失败'));
  await act(async () => button('拍照').click());
  expect(showToast).toHaveBeenCalledOnce();
  expect(Camera.getPhoto).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(HTMLInputElement.prototype.click).not.toHaveBeenCalled();
  expect(button('拍照').disabled).toBe(false);
});

it('opens and releases the viewfinder only on the web', async () => {
  vi.mocked(Capacitor.getPlatform).mockReturnValue('web');
  const track = { stop: vi.fn() };
  getUserMedia.mockResolvedValue({
    getTracks: () => [track],
    getVideoTracks: () => [track],
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(
    1920
  );
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(
    1080
  );
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
  await act(async () => {
    button('拍照识别咖啡豆').click();
    await import('./WebBeanCamera');
  });
  expect(container.querySelector('video')).not.toBeNull();
  expect(button('拍照').disabled).toBe(false);
  expect(track.stop).not.toHaveBeenCalled();
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(native.start).not.toHaveBeenCalled();
  expect(Camera.getPhoto).not.toHaveBeenCalled();
  await act(async () => button('取消').click());
  expect(track.stop).toHaveBeenCalledOnce();
});

it('switches to system camera permanently after web viewfinder fails', async () => {
  vi.mocked(Capacitor.getPlatform).mockReturnValue('web');
  getUserMedia.mockRejectedValueOnce(new Error('Camera failed'));
  const photo = new File([new Uint8Array([255, 216, 255])], 'bean.jpg', {
    type: 'image/jpeg',
  });
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
    this: HTMLInputElement
  ) {
    Object.defineProperty(this, 'files', { value: [photo] });
    this.dispatchEvent(new Event('change'));
  });

  await act(async () => {
    button('拍照识别咖啡豆').click();
    await import('./WebBeanCamera');
  });
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(container.querySelector('video')).toBeNull();
  expect(localStorage.getItem('beanImportUseSystemCamera')).toBe('1');
  expect(showToast).toHaveBeenCalledWith({
    type: 'info',
    title: '实时预览不可用，已切换为系统相机',
  });

  await act(async () => button('拍照识别咖啡豆').click());
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(container.querySelectorAll('img')).toHaveLength(1);
  expect(button('继续拍照')).toBeDefined();

  await act(async () => button('继续拍照').click());
  expect(container.querySelectorAll('img')).toHaveLength(2);
});

it('uses system camera directly when web viewfinder is unavailable', async () => {
  vi.mocked(Capacitor.getPlatform).mockReturnValue('web');
  vi.stubGlobal('isSecureContext', false);
  const photo = new File([new Uint8Array([255, 216, 255])], 'bean.jpg', {
    type: 'image/jpeg',
  });
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
    this: HTMLInputElement
  ) {
    Object.defineProperty(this, 'files', { value: [photo] });
    this.dispatchEvent(new Event('change'));
  });

  await act(async () => button('拍照识别咖啡豆').click());
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(container.querySelector('video')).toBeNull();
  expect(container.querySelectorAll('img')).toHaveLength(1);
});

it('falls back to web viewfinder when native shell lacks BrewGuideBeanCamera plugin', async () => {
  vi.mocked(Capacitor.getPlatform).mockReturnValue('android');
  vi.mocked(Capacitor.isPluginAvailable).mockReturnValue(false);
  const track = { stop: vi.fn() };
  getUserMedia.mockResolvedValue({
    getTracks: () => [track],
    getVideoTracks: () => [track],
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(
    1920
  );
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(
    1080
  );
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);

  await act(async () => {
    button('拍照识别咖啡豆').click();
    await import('./WebBeanCamera');
  });
  expect(native.start).not.toHaveBeenCalled();
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(container.querySelector('video')).not.toBeNull();
});

it('ignores duplicate taps and a photo returned after closing the import drawer', async () => {
  const photo = Promise.withResolvers<{ jpeg: string }>();
  native.capture.mockReturnValueOnce(photo.promise);
  await act(async () => button('拍照识别咖啡豆').click());
  await act(async () => {
    button('拍照').click();
    button('拍照').click();
  });
  expect(native.capture).toHaveBeenCalledOnce();
  await act(async () =>
    root.render(
      <BeanImportModal showForm={false} onImport={onImport} onClose={vi.fn()} />
    )
  );
  expect(native.stop).toHaveBeenCalledOnce();
  await act(async () => photo.resolve({ jpeg: '/9j/' }));
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(onImport).not.toHaveBeenCalled();
});
