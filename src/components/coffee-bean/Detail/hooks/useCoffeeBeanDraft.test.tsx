// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { CoffeeBean } from '@/types/app';
import { useCoffeeBeanStore } from '@/lib/stores/coffeeBeanStore';
import { notifyStoreUpsert } from '@/lib/supabase/realtime/handlers/StoreNotifier';
import {
  saveCoffeeBeanFormDraftSession,
  loadCoffeeBeanFormDraftSession,
  clearCoffeeBeanFormDraftSession,
} from '../coffeeBeanFormDraft';
import { useCoffeeBeanDraft } from './useCoffeeBeanDraft';

it('keeps the open draft across remote refreshes and reads fresh data on the next edit', async () => {
  const first = { id: 'first', timestamp: 1, name: 'First', notes: 'saved' };
  const second = { ...first, id: 'second', notes: 'other bean' };
  const remote = { ...first, timestamp: 2, notes: 'remote edit' };
  useCoffeeBeanStore.getState().setBeans([first, second]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);

  function Editor({ bean, open }: { bean: CoffeeBean; open: boolean }) {
    const persistedBean = useCoffeeBeanStore(state =>
      state.getBeanById(bean.id)
    );
    const { tempBean, setTempBean } = useCoffeeBeanDraft({
      propBean: bean,
      persistedBean: persistedBean ?? bean,
      isOpen: open,
      isEditMode: true,
      isFormMode: true,
      isAddMode: false,
      initialBeanState: 'roasted',
    });
    const edit = React.useCallback(
      () => setTempBean(prev => ({ ...prev, notes: 'my draft' })),
      [setTempBean]
    );
    return <button onClick={edit}>{tempBean.notes}</button>;
  }
  const render = (bean: CoffeeBean, open = true) =>
    act(() => root.render(<Editor bean={bean} open={open} />));
  try {
    render(first);
    act(() => host.querySelector('button')!.click());
    expect(host.textContent).toBe('my draft');
    await act(() => notifyStoreUpsert('coffee_beans', first.id, remote));
    expect(useCoffeeBeanStore.getState().getBeanById(first.id)?.notes).toBe(
      'remote edit'
    );
    expect(host.textContent).toBe('my draft');
    render(second);
    expect(host.textContent).toBe('other bean');
    render(first);
    expect(host.textContent).toBe('remote edit');
    act(() => host.querySelector('button')!.click());
    render(first, false);
    render(first);
    expect(host.textContent).toBe('remote edit');
  } finally {
    act(() => root.unmount());
    useCoffeeBeanStore.getState().setBeans([], false);
    vi.unstubAllGlobals();
  }
});

it('keeps the open recognition form separate from the manual draft when import reopens', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const bean = { name: 'Recognized' };
  const recognition = { bean, image: 'photo' };
  function Editor({ importing }: { importing: boolean }) {
    const form = useCoffeeBeanDraft({
      propBean: bean,
      persistedBean: null,
      isOpen: true,
      isAddMode: true,
      isEditMode: false,
      isFormMode: true,
      recognition: importing ? undefined : recognition,
      initialBeanState: 'roasted',
    });
    return (
      <button onClick={() => form.setTempBean({ name: 'Edited' })}>
        {form.recognitionImage}
      </button>
    );
  }
  try {
    saveCoffeeBeanFormDraftSession({
      version: 1,
      bean: { name: 'Manual' },
      updatedAt: 1,
    });
    act(() => root.render(<Editor importing={false} />));
    act(() => host.querySelector('button')!.click());
    act(() => root.render(<Editor importing />));
    expect(host.textContent).toBe('photo');
    window.dispatchEvent(new Event('pagehide'));
    expect(loadCoffeeBeanFormDraftSession()?.bean.name).toBe('Manual');
  } finally {
    act(() => root.unmount());
    clearCoffeeBeanFormDraftSession();
    vi.unstubAllGlobals();
  }
});
