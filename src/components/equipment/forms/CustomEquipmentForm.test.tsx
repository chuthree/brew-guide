// @vitest-environment jsdom
import React, { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CustomEquipment } from '@/lib/core/config';
import { RecordConflictError } from '@/lib/data/recordConflict';
import CustomEquipmentForm, {
  type CustomEquipmentFormHandle,
} from './CustomEquipmentForm';

const original: CustomEquipment = {
  id: 'custom-1',
  name: 'Original',
  animationType: 'custom',
  isCustom: true,
  timestamp: 10,
  customShapeSvg: '<svg />',
  customValveSvg: '<svg />',
  customValveOpenSvg: '<svg />',
  customPourAnimations: [
    {
      id: 'pour',
      name: 'Pour',
      customAnimationSvg: '<svg />',
      frames: [{ id: 'one', svgData: '<svg />' }],
    },
  ],
};

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('keeps the opening version, drawings and typed name on conflict during editing', async () => {
  const ref = createRef<CustomEquipmentFormHandle>();
  const save = vi.fn(async () => {
    throw new RecordConflictError();
  });
  const render = (equipment: CustomEquipment) =>
    act(async () => {
      root.render(
        <CustomEquipmentForm
          ref={ref}
          editor={{ kind: 'edit', original: equipment }}
          onSave={save}
          onCancel={vi.fn()}
        />
      );
    });
  await render(original);
  const name = container.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(name, 'Renamed');
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await render({
    ...original,
    timestamp: 20,
    customShapeSvg: '<svg id="remote"/>',
  });
  await act(async () => ref.current!.done());
  expect(save).toHaveBeenCalledWith({
    kind: 'edit',
    original,
    draft: expect.objectContaining({
      name: 'Renamed',
      customShapeSvg: original.customShapeSvg,
      customPourAnimations: original.customPourAnimations,
      customValveSvg: original.customValveSvg,
      customValveOpenSvg: original.customValveOpenSvg,
    }),
  });
  expect(name.value).toBe('Renamed');
  expect(container.textContent).toContain('记录已被其他操作更新');
});

it('preserves the custom valve and animations when a preset switch is cancelled', async () => {
  const ref = createRef<CustomEquipmentFormHandle>();
  const save = vi.fn().mockResolvedValue(undefined);
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  const equipment = { ...original, hasValve: true };
  const render = (page: 'form' | 'equipment-picker') =>
    act(async () => {
      root.render(
        <CustomEquipmentForm
          ref={ref}
          editor={{ kind: 'edit', original: equipment }}
          activeDrawerPage={page}
          onSave={save}
          onCancel={vi.fn()}
        />
      );
    });
  const select = async (label: string) => {
    await render('equipment-picker');
    const option = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    ).find(button => button.textContent === label);
    await act(async () => option!.click());
    await render('form');
  };
  await select('V60');
  await act(async () => ref.current!.done());
  expect(confirm).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  await select('自定义器具');
  await act(async () => ref.current!.done());
  expect(save).toHaveBeenCalledWith({
    kind: 'edit',
    original: equipment,
    draft: expect.objectContaining({
      hasValve: true,
      customShapeSvg: original.customShapeSvg,
      customValveSvg: original.customValveSvg,
      customPourAnimations: original.customPourAnimations,
    }),
  });
});
