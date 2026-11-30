// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import CoffeeBeanFormModal from './Modal';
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
