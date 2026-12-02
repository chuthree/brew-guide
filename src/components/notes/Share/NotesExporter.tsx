'use client';

import { toPng } from 'html-to-image';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { TempFileManager } from '@/lib/utils/tempFileManager';
import { waitForImages } from '@/lib/utils/waitForImages';
import { getSettingsStore } from '@/lib/stores/settingsStore';
import {
  brewingNoteImageRepository,
  coffeeBeanImageRepository,
} from '@/lib/data/repositories';
import type { BrewingNote } from '@/lib/core/config';
import type { CoffeeBean } from '@/types/app';
import type { SettingsOptions } from '@/components/settings/Settings';
import type { NotesViewMode } from '../types';
import type { NotesTableColumnKey } from '../List/tableColumns';
import NotesListView from '../List/ListView';

interface NotesExporterProps {
  selectedNotes: string[];
  notesData: BrewingNote[];
  equipmentNames: Record<string, string>;
  coffeeBeans: CoffeeBean[];
  settings?: SettingsOptions;
  viewMode: NotesViewMode;
  tableVisibleColumns: NotesTableColumnKey[];
  searchQuery?: string;
  notesContainerRef: React.RefObject<HTMLDivElement | null>;
  onSuccess: (message: string) => void;
  onInfo: (message: string) => void;
  onError: (message: string) => void;
  onComplete: (completed: boolean) => void;
}

const ignoreNoteAction = async () => {};

const clampRating = (value: number): number => Math.max(0, Math.min(5, value));

const formatTasteRatingValue = (value: number): string => {
  const normalized = clampRating(value);
  return Number.isInteger(normalized)
    ? normalized.toString()
    : normalized.toFixed(1);
};

const enhanceTasteRatingsForExport = (
  clone: HTMLElement,
  isDarkMode: boolean
) => {
  const ratings = clone.querySelectorAll<HTMLElement>('[data-taste-rating]');

  ratings.forEach(ratingElement => {
    const value = Number(ratingElement.dataset.tasteValue ?? 0);
    if (!Number.isFinite(value)) return;

    const normalized = clampRating(value);
    const valueLabel = ratingElement.querySelector<HTMLElement>(
      '[data-taste-value-label]'
    );
    const track =
      ratingElement.querySelector<HTMLElement>('[data-taste-track]');
    const fill = ratingElement.querySelector<HTMLElement>('[data-taste-fill]');

    if (valueLabel) {
      valueLabel.textContent = `${formatTasteRatingValue(normalized)}/5`;
      valueLabel.style.fontVariantNumeric = 'tabular-nums';
    }

    if (track) {
      const trackColor = isDarkMode
        ? 'rgba(64, 64, 64, 0.55)'
        : 'rgba(212, 212, 212, 0.7)';
      track.style.cssText += `;height:2px;border-radius:999px;background-color:${trackColor}`;
    }

    if (fill) {
      const fillColor = isDarkMode ? '#d4d4d4' : '#525252';
      fill.style.cssText += `;width:${(normalized / 5) * 100}%;border-radius:999px;background-color:${fillColor}`;
    }
  });
};

/**
 * 笔记导出组件，专门用于处理将选中的笔记导出为图片
 */
export async function exportSelectedNotes({
  selectedNotes,
  notesData,
  equipmentNames,
  coffeeBeans,
  settings,
  viewMode,
  tableVisibleColumns,
  searchQuery = '',
  notesContainerRef,
  onSuccess,
  onInfo,
  onError,
  onComplete,
}: NotesExporterProps) {
  if (selectedNotes.length === 0) {
    onError('请选择至少一条笔记');
    return;
  }

  let completed = false;
  let tempContainer: HTMLDivElement | undefined;
  let renderContainer: HTMLDivElement | undefined;
  let renderRoot: Root | undefined;

  try {
    const selectedNoteIds = new Set(selectedNotes);
    const selectedNotesData = notesData.filter(note =>
      selectedNoteIds.has(note.id)
    );
    const selectedBeanIds = new Set(selectedNotesData.map(note => note.beanId));
    // 先读取图片快照，避免临时卡片的异步图片尚未出现就被克隆。
    const [exportNotes, exportBeans] = await Promise.all([
      brewingNoteImageRepository.mergeNotes(selectedNotesData),
      Promise.all(
        coffeeBeans
          .filter(bean => selectedBeanIds.has(bean.id))
          .map(async bean => ({
            ...bean,
            image: await coffeeBeanImageRepository.getSource(bean.id, {
              preferThumbnail: true,
            }),
          }))
      ),
    ]);

    renderContainer = document.createElement('div');
    renderContainer.style.cssText = `position: absolute; left: -9999px; top: 0; width: ${notesContainerRef.current?.clientWidth || 375}px;`;
    renderContainer.setAttribute('aria-hidden', 'true');
    renderContainer.inert = true;
    const sourceContainer = document.createElement('div');
    renderContainer.appendChild(sourceContainer);
    document.body.appendChild(renderContainer);
    renderRoot = createRoot(sourceContainer);
    flushSync(() => {
      renderRoot!.render(
        <NotesListView
          selectedEquipment={null}
          filterMode="date"
          onNoteClick={ignoreNoteAction}
          onDeleteNote={ignoreNoteAction}
          preFilteredNotes={exportNotes}
          equipmentNames={equipmentNames}
          coffeeBeans={exportBeans}
          settings={settings}
          viewMode={viewMode}
          tableVisibleColumns={tableVisibleColumns}
          searchQuery={searchQuery}
          isSearching={Boolean(searchQuery)}
          isShareMode
          isExportMode
        />
      );
    });

    const allNoteElements =
      sourceContainer.querySelectorAll<HTMLElement>('[data-note-id]');
    if (allNoteElements.length !== selectedNoteIds.size) {
      throw new Error('笔记导出内容不完整');
    }

    // 创建一个临时容器用于导出
    tempContainer = document.createElement('div');
    const isDarkMode = document.documentElement.classList.contains('dark');
    const backgroundColor = isDarkMode ? '#171717' : '#fafafa';

    // 设置样式
    tempContainer.style.backgroundColor = backgroundColor;
    tempContainer.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    tempContainer.style.paddingTop = '12px';
    tempContainer.style.paddingBottom = '12px';

    if (isDarkMode) {
      tempContainer.classList.add('dark');
    }

    // 复制选中的笔记到临时容器
    const selectedNoteElements = Array.from(allNoteElements, original => ({
      clone: original.cloneNode(true) as HTMLElement,
      original,
    }));

    // 然后处理每个笔记元素并添加到临时容器
    for (let index = 0; index < selectedNoteElements.length; index++) {
      const { clone, original } = selectedNoteElements[index];

      // 移除第一个元素的上边距（容器已经有 padding）
      if (index === 0) {
        clone.style.marginTop = '0';
      }

      // 移除复选框 - 保留其父级div避免影响布局
      const checkbox = clone.querySelector('input[type="checkbox"]');
      if (checkbox) {
        checkbox.remove();
      }

      // 移除操作按钮 - 替代原来的直接移除父元素的方式
      const actionMenu = clone.querySelector('.action-menu-container');
      if (actionMenu) {
        // 保留操作按钮所在的元素位置，只移除内部内容
        actionMenu.innerHTML = '';
        (actionMenu as HTMLElement).style.display = 'none';
      }

      // 移除仅在导出时隐藏的元素
      const exportHiddenElements = clone.querySelectorAll(
        '[data-export-hidden="true"]'
      );
      exportHiddenElements.forEach(element => element.remove());

      // 处理 Next.js Image 组件 - 转换为原生 img 元素以确保在 html-to-image 中正确渲染
      // 核心思路：让图片 100% 填充，由父容器控制尺寸，而不是让图片自己决定尺寸
      const cloneImages = clone.querySelectorAll('img[src], img[srcSet]');
      const originalImages = original.querySelectorAll('img[src], img[srcSet]');

      cloneImages.forEach((img, imgIndex) => {
        const imgElement = img as HTMLImageElement;
        const parentContainer = imgElement.parentElement;

        // 获取原始元素中对应图片的父容器尺寸（原始元素在 DOM 中，可以正确获取尺寸）
        const originalImg = originalImages[imgIndex] as
          | HTMLImageElement
          | undefined;
        const originalParent = originalImg?.parentElement;

        // 创建新的 img 元素 - 不复制原有的 className
        const newImg = document.createElement('img');

        // 复制基本属性
        if (imgElement.src) newImg.src = imgElement.src;
        if (imgElement.alt) newImg.alt = imgElement.alt;

        // 给父容器设置明确的内联尺寸（从原始元素获取当前缩放后的实际尺寸）
        if (parentContainer && originalParent) {
          const originalRect = originalParent.getBoundingClientRect();
          parentContainer.style.width = `${originalRect.width}px`;
          parentContainer.style.height = `${originalRect.height}px`;
        }

        // 检查是否是相册视图中的图片（通过父元素类名判断）
        const isGalleryImage = imgElement.closest('.grid') !== null; // 相册视图使用grid布局
        const hasAspectSquare =
          parentContainer?.classList.contains('aspect-square');

        // 图片用 100% 填充父容器
        newImg.style.width = '100%';
        newImg.style.height = '100%';
        newImg.style.objectFit = 'cover';

        // 列表视图中的图片需要圆角
        if (!isGalleryImage && !hasAspectSquare) {
          newImg.style.borderRadius = '6px';
        }

        // 确保图片完全加载
        newImg.loading = 'eager';
        newImg.decoding = 'sync';

        // 替换原来的图片元素
        if (imgElement.parentNode) {
          imgElement.parentNode.replaceChild(newImg, imgElement);
        }
      });

      // 评分显示已经在界面上处理，不需要额外添加"总体评分"字样
      enhanceTasteRatingsForExport(clone, isDarkMode);

      // 如果是最后一条笔记，移除下边框
      if (index === selectedNoteElements.length - 1) {
        clone.style.borderBottom = 'none';
      }

      // 确保深色模式下的文本颜色正确
      if (isDarkMode) {
        const textElements = clone.querySelectorAll(
          'p, h1, h2, h3, h4, h5, span, div'
        );
        textElements.forEach((el: Element) => {
          if (el.classList.contains('text-neutral-800')) {
            el.classList.remove('text-neutral-800');
            el.classList.add('text-neutral-100');
          } else if (el.classList.contains('text-neutral-600')) {
            el.classList.remove('text-neutral-600');
            el.classList.add('text-neutral-400');
          }
        });

        // 处理进度条颜色
        const progressBars = clone.querySelectorAll('.bg-neutral-800');
        progressBars.forEach((el: Element) => {
          el.classList.remove('bg-neutral-800');
          el.classList.add('bg-neutral-100');
        });

        const progressBackgrounds = clone.querySelectorAll(
          '.bg-neutral-200\\/50'
        );
        progressBackgrounds.forEach((el: Element) => {
          el.classList.remove('bg-neutral-200/50');
          el.classList.add('bg-neutral-800');
        });
      }

      tempContainer.appendChild(clone);
    }

    // 等待所有图片加载完成
    await waitForImages(tempContainer);

    // 从 settingsStore 获取用户名
    const username = getSettingsStore().settings.username?.trim() || '';

    // 添加底部标记
    const footer = document.createElement('div');
    footer.style.display = 'flex';
    footer.style.alignItems = 'center';
    footer.style.justifyContent = 'center';
    footer.style.textAlign = 'center';
    footer.style.padding = '0 24px';
    footer.style.marginTop = '0px';
    footer.style.marginBottom = '8px';
    footer.style.fontSize = '10px';
    footer.style.fontWeight = '400';
    footer.style.letterSpacing = '0.04em';
    footer.style.lineHeight = '1.2';
    footer.style.opacity = '0.7';
    footer.style.color = isDarkMode ? '#737373' : '#a3a3a3';

    // 签名：(@用户名 · Brew Guide App)
    const signatureText = username
      ? `(@${username} · Brew Guide App)`
      : '(Brew Guide App)';
    footer.innerText = signatureText;

    tempContainer.appendChild(footer);

    // 添加到文档以便能够导出
    renderContainer.appendChild(tempContainer);

    // 使用html-to-image生成PNG
    const imageData = await toPng(tempContainer, {
      quality: 1,
      pixelRatio: 5,
      backgroundColor: backgroundColor,
      // 添加过滤器确保不包含隐藏元素
      filter: node => {
        // 跳过隐藏元素
        if (node instanceof HTMLElement) {
          const style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') {
            return false;
          }
        }
        return true;
      },
    });

    // 删除临时容器
    tempContainer.remove();

    const saveOutcome = await TempFileManager.saveImageFile(
      imageData,
      'brew-notes',
      {
        title: '我的咖啡冲煮笔记',
        text: '我的咖啡冲煮笔记',
        dialogTitle: '分享我的咖啡冲煮笔记',
      }
    );

    if (saveOutcome === 'activation-required') {
      onInfo('笔记图片已生成，请再次点击分享');
      return;
    }

    if (saveOutcome === 'cancelled') {
      onInfo('已取消分享');
      return;
    }

    completed = true;
    onSuccess(
      saveOutcome === 'saved'
        ? '已保存到系统相册'
        : saveOutcome === 'downloaded'
          ? '已开始下载图片'
          : '已打开系统分享'
    );
  } catch (error) {
    console.error('生成笔记图片失败:', error);

    // 提供更详细的错误信息
    let errorMessage = '保存图片失败，请重试';
    if (error instanceof Error) {
      if (error.message.includes('canvas')) {
        errorMessage = '图片渲染失败，请检查图片是否正常显示';
      } else if (error.message.includes('network')) {
        errorMessage = '网络错误，请检查图片是否能正常加载';
      } else if (error.message.includes('timeout')) {
        errorMessage = '图片加载超时，请重试';
      }
    }

    onError(errorMessage);
  } finally {
    renderRoot?.unmount();
    renderContainer?.remove();
    tempContainer?.remove();
    onComplete(completed);
  }
}
