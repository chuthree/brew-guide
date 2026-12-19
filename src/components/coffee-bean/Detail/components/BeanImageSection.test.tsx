// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import BeanImageSection from './BeanImageSection';

const back = 'data:image/png;base64,BBBB';
vi.mock('@/lib/hooks/useCoffeeBeanImage', () => ({
  useCoffeeBeanImage: (id: string, { side }: { side?: string }) =>
    id && side === 'back' ? back : undefined,
}));
vi.mock('@/lib/data/repositories', () => ({
  coffeeBeanImageRepository: { getSource: vi.fn() },
}));

it('allows adding a back with a front photo or roaster logo and opens existing back photos', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn();
  const selectImage = vi.fn();
  const front = 'data:image/png;base64,AAAA';
  const render = (
    adding: boolean,
    image?: string,
    logo: string | null = null
  ) =>
    act(async () =>
      root.render(
        <BeanImageSection
          bean={adding ? null : { id: 'bean', name: 'Ethiopia', timestamp: 1 }}
          tempBean={{ image }}
          isAddMode={adding}
          roasterLogo={logo}
          recognitionImage={front}
          actions={{ busy: null, selectImage, save: vi.fn() }}
          setTempBean={vi.fn()}
          onImageClick={open}
        />
      )
    );
  const addBack = () =>
    host.querySelector<HTMLButtonElement>('button[title="添加背面图片"]');
  try {
    await render(true);
    expect(addBack()).toBeNull();
    await render(true, undefined, 'data:image/png;base64,CCCC');
    addBack()!.click();
    expect(selectImage).toHaveBeenCalledWith('gallery', 'back');
    await render(true, front);
    expect(addBack()).not.toBeNull();

    await render(false);
    const image = host.querySelector('img');
    expect(image?.getAttribute('src')).toBe(back);
    await act(async () => image!.click());
    expect(open).toHaveBeenCalledWith(back, undefined, image);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
