import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CustomEquipment, Method } from '@/lib/core/config';
import { resolvePickerSelection } from './noteCatalogSelection';

const capturedSelectorProps = vi.hoisted(() => ({
  current: null as null | {
    selectedEquipment: string;
    selectedMethod: string;
    initialParams?: Partial<Method['params']>;
    preserveMeasuredParams?: boolean;
  },
}));

vi.mock('./PickerDrawerFrame', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('./EquipmentCategoryBar', () => ({
  default: () => null,
}));

vi.mock('./MethodSelector', () => ({
  default: (props: {
    selectedEquipment: string;
    selectedMethod: string;
    initialParams?: Partial<Method['params']>;
    preserveMeasuredParams?: boolean;
  }) => {
    capturedSelectorProps.current = props;
    return null;
  },
}));

import EquipmentMethodPickerDrawer from './EquipmentMethodPickerDrawer';

describe('resolvePickerSelection', () => {
  it('resolves builtin preset IDs on builtin and custom equipment', () => {
    expect(
      resolvePickerSelection(
        { equipment: 'V60', method: 'preset:V60:single-pour' },
        [],
        {}
      )
    ).toEqual({ equipmentId: 'V60', methodKey: '一刀流' });

    const customV60: CustomEquipment = {
      id: 'custom-v60-1',
      name: '陶瓷 V60',
      isCustom: true,
      animationType: 'v60',
      hasValve: false,
    };
    expect(
      resolvePickerSelection(
        { equipment: 'custom-v60-1', method: 'preset:V60:three-stage' },
        [customV60],
        {}
      )
    ).toEqual({ equipmentId: 'custom-v60-1', methodKey: '三段式' });
  });

  it('resolves legacy builtin index aliases and custom method IDs', () => {
    expect(
      resolvePickerSelection(
        { equipment: 'V60', method: 'builtin:V60:1' },
        [],
        {}
      )
    ).toEqual({ equipmentId: 'V60', methodKey: '三段式' });

    const customMethod: Method = {
      id: 'method-custom-1',
      name: '重命名后的方案',
      params: {
        coffee: '16g',
        water: '240g',
        ratio: '1:15',
        grindSize: '中细',
        temp: '92°C',
        stages: [],
      },
    };
    expect(
      resolvePickerSelection(
        { equipment: 'V60', method: 'method-custom-1' },
        [],
        { V60: [customMethod] }
      )
    ).toEqual({ equipmentId: 'V60', methodKey: 'method-custom-1' });
  });
});

describe('EquipmentMethodPickerDrawer initial selection', () => {
  it('resolves preset method IDs and preserves note params for MethodSelector', () => {
    capturedSelectorProps.current = null;
    const noteParams = {
      coffee: '18g',
      water: '270g',
      ratio: '1:15',
      grindSize: '中细',
      temp: '93°C',
    };

    renderToStaticMarkup(
      <EquipmentMethodPickerDrawer
        isOpen
        onClose={() => {}}
        onSelect={() => {}}
        selectedEquipmentId="V60"
        selectedMethodId="preset:V60:single-pour"
        initialParams={noteParams}
      />
    );

    expect(capturedSelectorProps.current).toMatchObject({
      selectedEquipment: 'V60',
      selectedMethod: '一刀流',
      initialParams: noteParams,
      preserveMeasuredParams: true,
    });
  });

  it('resolves legacy equipment names alongside preset method IDs', () => {
    capturedSelectorProps.current = null;
    const noteParams = {
      coffee: '20g',
      water: '300g',
      ratio: '1:15',
      grindSize: '中',
      temp: '92°C',
    };

    renderToStaticMarkup(
      <EquipmentMethodPickerDrawer
        isOpen
        onClose={() => {}}
        onSelect={() => {}}
        selectedEquipmentId="聪明杯"
        selectedMethodId="preset:CleverDripper:simple"
        initialParams={noteParams}
      />
    );

    expect(capturedSelectorProps.current).toMatchObject({
      selectedEquipment: 'CleverDripper',
      selectedMethod: '简单冲煮方案',
      initialParams: noteParams,
      preserveMeasuredParams: true,
    });
  });

  it('passes coffee-only placeholder params without preserving measured params when no method was selected', () => {
    capturedSelectorProps.current = null;
    const coffeeOnlyParams = {
      coffee: '18g',
      water: '',
      ratio: '',
      grindSize: '',
      temp: '',
    };

    renderToStaticMarkup(
      <EquipmentMethodPickerDrawer
        isOpen
        onClose={() => {}}
        onSelect={() => {}}
        selectedEquipmentId=""
        selectedMethodId=""
        initialParams={coffeeOnlyParams}
      />
    );

    expect(capturedSelectorProps.current).toMatchObject({
      selectedEquipment: '',
      selectedMethod: '',
      initialParams: coffeeOnlyParams,
      preserveMeasuredParams: false,
    });
  });
});
