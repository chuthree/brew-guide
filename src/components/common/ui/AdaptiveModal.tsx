'use client';

import React, {
  useState,
  useEffect,
  useRef,
  forwardRef,
  useImperativeHandle,
  useId,
} from 'react';
import { Capacitor } from '@capacitor/core';
import { useModalHistory } from '@/lib/hooks/useModalHistory';
import { useThemeColor } from '@/lib/hooks/useThemeColor';
import {
  getChildPageStyle,
  IOS_TRANSITION_CONFIG,
  useIsDesktopLayout,
  usePageTransitionState,
} from '@/lib/navigation/pageTransition';

/**
 * 底部抽屉动画配置（大屏幕）
 * 使用与现有 NoteSteppedFormModal/BrewingNoteEditModal 相同的配置
 */
export const DRAWER_TRANSITION = {
  duration: 400, // ms
  easing: 'cubic-bezier(0.32, 0.72, 0, 1)', // 现有抽屉使用的缓动曲线
};

/**
 * 遮罩层动画配置
 */
export const OVERLAY_TRANSITION = {
  duration: DRAWER_TRANSITION.duration, // ms - 与抽屉动画同步
  easing: DRAWER_TRANSITION.easing,
};

export interface AdaptiveModalProps {
  /** 控制模态框是否打开 */
  isOpen: boolean;

  /** 关闭模态框的回调 */
  onClose: () => void;

  /**
   * 模态框内容
   * 支持 render props 模式获取当前模式信息
   */
  children:
    | React.ReactNode
    | ((props: {
        isMediumScreen: boolean;
        isFullscreen: boolean;
      }) => React.ReactNode);

  /**
   * 模态框历史栈 ID（用于返回键管理）
   * 省略时自动生成 ID，null 表示调用方管理历史（如多步骤表单）。
   */
  historyId?: string | null;

  /**
   * 退出动画完成后的回调
   * 适合在此时机清理数据
   */
  onExitComplete?: () => void;

  /**
   * 抽屉最大宽度（仅 Drawer Mode 生效）
   * @default '480px'
   */
  drawerMaxWidth?: string;

  /**
   * 抽屉高度（仅 Drawer Mode 生效）
   * @default '85vh'
   */
  drawerHeight?: string;

  /**
   * 自定义类名（应用于内容容器）
   */
  className?: string;

  /**
   * 是否在 Drawer Mode 显示遮罩
   * @default true
   */
  showDrawerOverlay?: boolean;
}

export interface AdaptiveModalHandle {
  /** 获取内容容器的 DOM 引用 */
  getContentRef: () => HTMLDivElement | null;
}

type AdaptiveModalMode = 'drawer' | 'fullscreen';

/**
 * 统一响应式模态组件
 *
 * 根据屏幕尺寸自动切换显示模式：
 * - md 以下（< 768px）：全屏模式，iOS 风格转场动画
 * - md 以上（>= 768px）：底部抽屉模式，居中显示
 *
 * ## 特性
 * - 自动响应屏幕尺寸变化
 * - 支持返回键/手势关闭
 * - 模式切换时遮罩层平滑过渡
 * - iOS 输入框自动滚动到可见区域
 *
 * @example
 * ```tsx
 * <AdaptiveModal isOpen={isOpen} onClose={onClose}>
 *   <div className="p-6">
 *     <h2>标题</h2>
 *     <p>内容</p>
 *   </div>
 * </AdaptiveModal>
 * ```
 *
 * @example
 * ```tsx
 * // 使用 render props 获取当前模式
 * <AdaptiveModal isOpen={isOpen} onClose={onClose}>
 *   {({ isMediumScreen, isFullscreen }) => (
 *     <div className={isFullscreen ? 'pt-safe-top' : ''}>
 *       内容
 *     </div>
 *   )}
 * </AdaptiveModal>
 * ```
 */
const AdaptiveModal = forwardRef<AdaptiveModalHandle, AdaptiveModalProps>(
  (
    {
      isOpen,
      onClose,
      children,
      historyId,
      onExitComplete,
      drawerMaxWidth = '480px',
      drawerHeight = '85vh',
      className = '',
      showDrawerOverlay = true,
    },
    ref
  ) => {
    const isMediumScreen = useIsDesktopLayout();
    const autoHistoryId = useId();
    const modalMode: AdaptiveModalMode = isMediumScreen
      ? 'drawer'
      : 'fullscreen';
    const contentRef = useRef<HTMLDivElement>(null);
    const modalRef = useRef<HTMLDivElement>(null);

    // 退出过程中保持关闭前的布局，即使此时窗口尺寸改变。
    const [openLayout, setOpenLayout] = useState({
      mode: modalMode,
      showDrawerOverlay,
    });
    if (
      isOpen &&
      (openLayout.mode !== modalMode ||
        openLayout.showDrawerOverlay !== showDrawerOverlay)
    ) {
      setOpenLayout({ mode: modalMode, showDrawerOverlay });
    }
    const renderMode = isOpen ? modalMode : openLayout.mode;
    const renderIsMediumScreen = renderMode === 'drawer';
    const renderShowDrawerOverlay = isOpen
      ? showDrawerOverlay
      : openLayout.showDrawerOverlay;
    const { shouldRender, isVisible, skipNextExitAnimation } =
      usePageTransitionState(
        isOpen,
        renderIsMediumScreen
          ? DRAWER_TRANSITION.duration
          : IOS_TRANSITION_CONFIG.duration,
        onExitComplete
      );
    const overlayVisible =
      isVisible && renderIsMediumScreen && renderShowDrawerOverlay;

    // 平台检测
    const [isIOS, setIsIOS] = useState(false);

    // 暴露方法给父组件
    useImperativeHandle(
      ref,
      () => ({
        getContentRef: () => contentRef.current,
      }),
      []
    );

    // 同步顶部安全区颜色（仅在遮罩层可见时）
    const themeColorOverlayRef = useThemeColor({
      useOverlay: overlayVisible,
      enabled: isOpen && overlayVisible,
    });

    // 集成历史栈管理，支持返回键关闭
    useModalHistory({
      id: historyId ?? autoHistoryId,
      isOpen: isOpen && historyId !== null,
      onClose: event => {
        if (!isMediumScreen && event.source === 'history')
          skipNextExitAnimation();
        onClose();
      },
    });

    // 检测平台
    useEffect(() => {
      if (Capacitor.isNativePlatform()) {
        const platform = Capacitor.getPlatform();
        setIsIOS(platform === 'ios');
      }
    }, []);

    // 监听输入框聚焦，确保在 iOS 上输入框可见
    useEffect(() => {
      if (!shouldRender) return;

      const modalElement = modalRef.current;
      if (!modalElement) return;

      const handleInputFocus = (e: Event) => {
        const target = e.target as HTMLElement;

        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT')
        ) {
          if (isIOS) {
            setTimeout(() => {
              target.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
              });
            }, 300);
          }
        }
      };

      modalElement.addEventListener('focusin', handleInputFocus);

      return () => {
        modalElement.removeEventListener('focusin', handleInputFocus);
      };
    }, [shouldRender, isIOS]);

    // 渲染 children
    const renderChildren = () => {
      if (typeof children === 'function') {
        return children({
          isMediumScreen: renderIsMediumScreen,
          isFullscreen: !renderIsMediumScreen,
        });
      }
      return children;
    };

    if (!shouldRender) return null;

    return (
      <>
        {/* 抽屉遮罩 */}
        {renderIsMediumScreen && renderShowDrawerOverlay && (
          <div
            ref={themeColorOverlayRef}
            className="fixed inset-0 z-40 bg-black/50 transition-opacity"
            style={{
              transitionDuration: `${OVERLAY_TRANSITION.duration}ms`,
              transitionTimingFunction: OVERLAY_TRANSITION.easing,
              opacity: overlayVisible ? 1 : 0,
            }}
          />
        )}

        {/* 保持同一个内容节点，避免尺寸变化时卸载表单状态 */}
        <div
          ref={modalRef}
          className={
            renderIsMediumScreen
              ? `pb-safe-bottom fixed inset-x-0 bottom-0 z-50 mx-auto flex flex-col rounded-t-3xl bg-neutral-50 shadow-xl dark:bg-neutral-900 ${className}`
              : `pt-safe-top pb-safe-bottom fixed inset-0 z-50 flex flex-col bg-neutral-50 dark:bg-neutral-900 ${className}`
          }
          style={
            renderIsMediumScreen
              ? {
                  maxWidth: drawerMaxWidth,
                  height: drawerHeight,
                  transform: isVisible ? 'translateY(0)' : 'translateY(100%)',
                  transition: `transform ${DRAWER_TRANSITION.duration}ms ${DRAWER_TRANSITION.easing}`,
                }
              : {
                  ...getChildPageStyle(isVisible),
                  pointerEvents: isOpen ? undefined : 'none',
                }
          }
        >
          <div
            ref={contentRef}
            className="flex h-full flex-col overflow-hidden"
          >
            {renderChildren()}
          </div>
        </div>
      </>
    );
  }
);

AdaptiveModal.displayName = 'AdaptiveModal';

export default AdaptiveModal;
