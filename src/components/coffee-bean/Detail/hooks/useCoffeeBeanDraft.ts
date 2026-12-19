'use client';

import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { BeanRecognition, CoffeeBeanFormInput } from '../../Form/types';
import type { CoffeeBean } from '@/types/app';
import type { RoasterSettings } from '@/lib/utils/beanVarietyUtils';
import { prepareCoffeeBeanRoasterFieldsForFormDraft } from '@/lib/utils/coffeeBeanUtils';
import {
  clearCoffeeBeanFormDraftSession,
  hasCoffeeBeanFormDraftContent,
  loadCoffeeBeanFormDraftSession,
  normalizeCoffeeBeanFormDraft,
  saveCoffeeBeanFormDraftSession,
} from '../coffeeBeanFormDraft';

interface UseCoffeeBeanDraftOptions {
  isAddMode: boolean;
  recognition?: BeanRecognition;
  isEditMode: boolean;
  isFormMode: boolean;
  isOpen: boolean;
  propBean: CoffeeBeanFormInput | null;
  persistedBean: CoffeeBean | null;
  initialBeanState: 'green' | 'roasted';
  roasterFieldEnabled?: boolean;
  roasterSeparator?: ' ' | '/';
}

const createBlendComponent = () => ({
  origin: '',
  country: '',
  region: '',
  estate: '',
  processingStation: '',
  altitude: '',
  process: '',
  batch: '',
  variety: '',
});

export const useCoffeeBeanDraft = ({
  isAddMode,
  recognition,
  isEditMode,
  isFormMode,
  isOpen,
  propBean,
  persistedBean,
  initialBeanState,
  roasterFieldEnabled,
  roasterSeparator,
}: UseCoffeeBeanDraftOptions) => {
  const target = propBean?.id ?? propBean ?? initialBeanState;
  const [tempBean, setTempBean] = useState<Partial<CoffeeBean>>({});
  const [baseline, setBaseline] = useState<{
    target: typeof target;
    isEditMode: boolean;
    recognition?: BeanRecognition;
    original: CoffeeBean | null;
    draft: Partial<CoffeeBean>;
    roasterSettings: RoasterSettings;
  } | null>(null);
  const latestTempBeanRef = useRef(tempBean);
  const latestHasDraftContentRef = useRef(false);
  const shouldAutoPersistDraftRef = useRef(true);

  // The store remains live, but the form owns its snapshot until this session ends.
  if (!isOpen || !isFormMode) {
    if (baseline) setBaseline(null);
  } else if (
    baseline?.target !== target ||
    baseline.isEditMode !== isEditMode
  ) {
    const sourceBean = isEditMode ? persistedBean : propBean;
    const settings = { roasterFieldEnabled, separator: roasterSeparator };
    const draft = prepareCoffeeBeanRoasterFieldsForFormDraft<
      Partial<CoffeeBean>
    >(
      sourceBean
        ? {
            ...sourceBean,
            blendComponents: sourceBean.blendComponents?.length
              ? sourceBean.blendComponents
              : [createBlendComponent()],
          }
        : {
            name: '',
            beanState: initialBeanState,
            beanType: 'filter',
            capacity: '',
            remaining: '',
            roastLevel: '',
            roastDate: '',
            purchaseDate: '',
            flavor: [],
            notes: '',
            blendComponents: [createBlendComponent()],
          },
      settings
    );
    const saved =
      isAddMode && !propBean ? loadCoffeeBeanFormDraftSession() : null;
    setBaseline({
      target,
      isEditMode,
      recognition,
      original: isEditMode ? persistedBean : null,
      draft,
      roasterSettings: { roasterFieldEnabled, roasterSeparator },
    });
    setTempBean(
      saved
        ? prepareCoffeeBeanRoasterFieldsForFormDraft(saved.bean, settings)
        : draft
    );
  }

  useLayoutEffect(() => {
    if (baseline) shouldAutoPersistDraftRef.current = true;
  }, [baseline]);

  // 再次打开导入抽屉时，当前表单仍沿用打开时的识别图片和草稿规则。
  const canSaveDraft = isAddMode && !baseline?.recognition;
  const hasAddDraftContent = useMemo(
    () =>
      canSaveDraft &&
      !!baseline &&
      hasCoffeeBeanFormDraftContent(tempBean, baseline.draft),
    [baseline, canSaveDraft, tempBean]
  );

  useEffect(() => {
    latestTempBeanRef.current = tempBean;
    latestHasDraftContentRef.current = hasAddDraftContent;
  }, [hasAddDraftContent, tempBean]);

  const persistAddDraftSnapshot = useCallback(() => {
    if (
      !canSaveDraft ||
      !shouldAutoPersistDraftRef.current ||
      !latestHasDraftContentRef.current
    ) {
      return;
    }

    saveCoffeeBeanFormDraftSession({
      version: 1,
      bean: normalizeCoffeeBeanFormDraft(latestTempBeanRef.current),
      updatedAt: Date.now(),
    });
  }, [canSaveDraft]);

  useEffect(() => {
    if (!isOpen || !canSaveDraft) return;

    const handlePageHide = () => persistAddDraftSnapshot();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') persistAddDraftSnapshot();
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let removeAppStateListener: (() => void) | undefined;
    let isDisposed = false;

    if (Capacitor.isNativePlatform()) {
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) persistAddDraftSnapshot();
      }).then(listener => {
        if (isDisposed) {
          listener.remove();
          return;
        }
        removeAppStateListener = () => listener.remove();
      });
    }

    return () => {
      isDisposed = true;
      persistAddDraftSnapshot();
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      removeAppStateListener?.();
    };
  }, [canSaveDraft, isOpen, persistAddDraftSnapshot]);

  const disableAutoPersist = useCallback(() => {
    shouldAutoPersistDraftRef.current = false;
  }, []);

  const saveDraft = useCallback(() => {
    if (!hasAddDraftContent) return false;

    saveCoffeeBeanFormDraftSession({
      version: 1,
      bean: normalizeCoffeeBeanFormDraft(tempBean),
      updatedAt: Date.now(),
    });
    return true;
  }, [hasAddDraftContent, tempBean]);

  const clearDraft = useCallback(() => {
    clearCoffeeBeanFormDraftSession();
  }, []);

  return {
    formSession: baseline?.draft,
    recognitionImage: baseline?.recognition?.image,
    canSaveDraft,
    originalBean: baseline?.original,
    draftRoasterSettings: baseline?.roasterSettings,
    tempBean,
    setTempBean,
    hasAddDraftContent,
    hasDraftContentRef: latestHasDraftContentRef,
    disableAutoPersist,
    saveDraft,
    clearDraft,
  };
};
