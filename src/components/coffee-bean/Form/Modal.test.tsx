// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import CoffeeBeanFormModal from './Modal';
import * as imageCapture from '@/lib/utils/imageCapture';
import * as imageProcessing from '@/lib/images/imageProcessing';
import * as settingsStore from '@/lib/stores/settingsStore';
import type { CoffeeBean } from '@/types/app';

const imageStore = vi.hoisted(() => ({
  getSource: vi.fn(),
  mergeBean: vi.fn(),
}));
vi.mock('@/lib/data/repositories', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/data/repositories')>()),
  coffeeBeanImageRepository: imageStore,
}));
vi.mock('@/lib/hooks/useThemeColor', () => ({ useThemeColor: () => null }));
vi.mock('@/lib/hooks/useModalHistory', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/hooks/useModalHistory')>()),
  useMultiStepModalHistory: () => {},
}));

it('keeps typed fields when the original bean photo finishes loading', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const bean: CoffeeBean = {
    id: 'selected',
    timestamp: 1,
    name: 'Saved',
    capacity: '250',
  };
  const picture = 'data:image/png;base64,AAAA';
  let finish!: () => void;
  const loading = new Promise<void>(resolve => {
    finish = resolve;
  });
  imageStore.getSource.mockImplementation(async (_id, { side }) => {
    await loading;
    return side === 'front' ? picture : undefined;
  });
  imageStore.mergeBean.mockImplementation(async () => {
    await loading;
    return { ...bean, image: picture };
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  const onSave = vi.fn().mockResolvedValue(true);
  const onClose = vi.fn();
  const render = (show: boolean) =>
    act(() =>
      root.render(
        <CoffeeBeanFormModal
          showForm={show}
          initialBean={show ? bean : null}
          onSave={onSave}
          onClose={onClose}
        />
      )
    );
  try {
    render(false);
    render(true);
    const name = () =>
      host.querySelector<HTMLInputElement>('input[placeholder*="咖啡豆名称"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(name(), 'Typed while loading');
      name().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(name().value).toBe('Typed while loading');
    await act(async () => {
      finish();
      await loading;
    });
    expect(name().value).toBe('Typed while loading');
    expect(
      host.querySelector('img[alt="咖啡豆正面"]')?.getAttribute('src')
    ).toBe(picture);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

const front = 'data:image/png;base64,AAAA';
const back = 'data:image/png;base64,BBBB';

async function renderBeanForm(bean?: CoffeeBean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const button = (title: string) =>
    host.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!;
  const onSave = vi.fn().mockResolvedValue(false);
  await act(async () =>
    root.render(
      <CoffeeBeanFormModal
        showForm
        initialBean={bean ?? { name: 'Ethiopia' }}
        recognitionImage={bean ? undefined : front}
        onSave={onSave}
        onClose={vi.fn()}
      />
    )
  );
  const input = (placeholder: string) =>
    host.querySelector<HTMLInputElement>(
      `input[placeholder="${placeholder}"]`
    )!;
  return { input, button, onSave };
}

it.each([
  ['14g', '100', '14', '100'],
  [' 14 ', '100 g', '14', '100'],
  ['14.', '100', '14', '100'],
  ['0克', '100', '0', '100'],
  ['14.125', '100.125g', '14.125', '100.125'],
  ['', '100', '', '100'],
])(
  'shows the remaining grams when editing "%s" / "%s" without changing stock',
  async (remaining, capacity, expectedRemaining, expectedCapacity) => {
    imageStore.getSource.mockResolvedValue(undefined);
    const { input, button, onSave } = await renderBeanForm({
      id: 'saved',
      timestamp: 1,
      name: 'Saved',
      capacity,
      remaining,
    });
    expect(input('剩余量').value).toBe(expectedRemaining);
    expect(input('总量').value).toBe(expectedCapacity);
    act(() => {
      input('总量').dispatchEvent(new Event('focusout', { bubbles: true }));
    });
    await act(async () => button('快速保存').click());
    expect(onSave.mock.calls[0][0]).toMatchObject({ capacity, remaining });
  }
);

it('saves edited amounts after opening a bean with gram units', async () => {
  imageStore.getSource.mockResolvedValue(undefined);
  const { input, button, onSave } = await renderBeanForm({
    id: 'saved',
    timestamp: 1,
    name: 'Saved',
    capacity: '100g',
    remaining: '14g',
  });
  for (const [field, value] of [
    ['总量', '120'],
    ['剩余量', '12.5'],
  ]) {
    const element = input(field);
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      element.dispatchEvent(new Event('focusout', { bubbles: true }));
    });
    expect(element.value).toBe(value);
  }
  await act(async () => button('快速保存').click());
  expect(onSave.mock.calls[0][0]).toMatchObject({
    capacity: '120',
    remaining: '12.5',
  });
});

it('waits for the back photo, saves once and allows retry after failure', async () => {
  const reading = Promise.withResolvers<File>();
  vi.spyOn(imageCapture, 'captureImage').mockReturnValueOnce(reading.promise);
  const processing = Promise.withResolvers<string>();
  vi.spyOn(imageProcessing, 'processImageFile').mockReturnValueOnce(
    processing.promise
  );
  const { button, onSave } = await renderBeanForm();
  expect(button('添加背面图片')).toBeNull();
  await act(async () => button('使用识别图片作为正面').click());
  await act(async () => button('添加背面图片').click());
  const save = button('快速保存');
  await act(async () => save.click());
  expect(onSave).not.toHaveBeenCalled();
  await act(async () => reading.resolve(new File(['back'], 'back.jpg')));
  expect(save.disabled).toBe(true);
  await act(async () => processing.resolve(back));

  const saving = Promise.withResolvers<boolean>();
  onSave.mockReturnValueOnce(saving.promise);
  await act(async () => {
    save.click();
    save.click();
  });
  expect(save.disabled).toBe(true);
  expect(onSave).toHaveBeenCalledOnce();
  const submitted = onSave.mock.calls[0][0];
  expect(submitted).toMatchObject({ image: front, backImage: back });
  expect(submitted).not.toHaveProperty('id');
  expect(submitted).not.toHaveProperty('timestamp');

  await act(async () => saving.resolve(false));
  await act(async () => save.click());
  expect(onSave).toHaveBeenNthCalledWith(2, submitted);
});

it('allows a back photo without saving the roaster logo as the front', async () => {
  vi.spyOn(imageCapture, 'captureImage')
    .mockRejectedValueOnce(new Error('用户取消了图片选择'))
    .mockResolvedValueOnce(new File(['back'], 'back.jpg'));
  vi.spyOn(settingsStore, 'useRoasterLogo').mockReturnValue(
    'data:image/png;base64,CCCC'
  );
  vi.spyOn(imageProcessing, 'processImageFile').mockResolvedValueOnce(back);
  const { button, onSave } = await renderBeanForm();
  await act(async () => button('添加背面图片').click());
  expect(button('快速保存').disabled).toBe(false);
  await act(async () => button('添加背面图片').click());
  await act(async () => button('快速保存').click());
  const submitted = onSave.mock.calls[0][0];
  expect(submitted.image).toBeUndefined();
  expect(submitted.backImage).toBe(back);
});
