// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { CustomEquipment, Method } from '@/lib/core/config';
import CustomMethodForm from './CustomMethodForm';

const equipment: CustomEquipment = {
  id: 'v60',
  name: 'V60',
  isCustom: true,
  animationType: 'v60',
};
const method: Method = {
  id: 'recipe',
  name: 'Original',
  params: {
    coffee: '15g',
    water: '225g',
    ratio: '1:15',
    grindSize: '中',
    temp: '93°C',
    stages: [],
  },
};

it.each([undefined, method])(
  'keeps the typed name when the equipment refreshes',
  initialMethod => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const onSave = vi.fn();
    const onBack = vi.fn();
    const render = (current: CustomEquipment) =>
      act(() =>
        root.render(
          <CustomMethodForm
            customEquipment={current}
            initialMethod={initialMethod}
            onSave={onSave}
            onBack={onBack}
          />
        )
      );
    try {
      render(equipment);
      const input = host.querySelector('input')!;
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )!.set!.call(input, 'My recipe');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(input.value).toBe('My recipe');
      render({ ...equipment });
      expect(host.querySelector('input')?.value).toBe('My recipe');
      expect(onSave).not.toHaveBeenCalled();
      expect(onBack).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);
