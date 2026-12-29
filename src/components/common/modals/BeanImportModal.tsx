'use client';

import React, {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
} from 'react';
import { motion } from 'framer-motion';
import { Capacitor } from '@capacitor/core';
import dynamic from 'next/dynamic';
import { Check, X } from 'lucide-react';
import NativeBeanCamera from './NativeBeanCamera';
import CornerBorder from './CornerBorder';
import ActionDrawer from '@/components/common/ui/ActionDrawer';
import { showToast } from '@/components/common/feedback/LightToast';
import { useCopy } from '@/lib/hooks/useCopy';
import CopyFailureDrawer from '@/components/common/feedback/CopyFailureDrawer';
import { useModalHistory } from '@/lib/hooks/useModalHistory';
import AddCircleIcon from '@public/images/icons/ui/add-circle.svg';
import AddBoxIcon from '@public/images/icons/ui/add-box.svg';
import { SettingsOptions } from '@/components/settings/Settings';
import {
  buildBeanRecognitionPrompt,
  recognizeBeanImage,
  DEFAULT_BEAN_RECOGNITION_API_BASE_URL,
  DEFAULT_BEAN_RECOGNITION_PROMPT,
  type CustomBeanRecognitionConfig,
} from '@/lib/api/beanRecognition';
import { normalizeCoffeeBeanPayloadForFieldConfig } from '@/lib/coffee-beans/beanFields';
import { prepareRecognizedBeanImages } from '@/lib/coffee-beans/beanImportImage';
import {
  MAX_RECOGNITION_SOURCE_BYTES,
  readRecognitionSourceImage,
} from '@/lib/api/shared/recognitionUpload.js';
import {
  processImageFile,
  BEAN_IMAGE_COMPRESSION_OPTIONS,
} from '@/lib/images/imageProcessing';
import { STILL_IMAGE_ACCEPT } from '@/lib/images/stillImageUpload.js';
import {
  isImageSelectionCancelled,
  pickNativeGalleryImageFiles,
  shouldUseNativeGalleryPicker,
} from '@/lib/utils/imageCapture';
import { selectBrowserImage } from '@/lib/utils/selectBrowserImage';

const WebBeanCamera = dynamic(() => import('./WebBeanCamera'), { ssr: false });
const SYSTEM_CAMERA_KEY = 'beanImportUseSystemCamera';

function canUseNativeBeanCamera() {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.isPluginAvailable('BrewGuideBeanCamera')
  );
}

function canUseWebViewfinder() {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

export interface BeanImportOptions {
  reviewBeforeSave: boolean;
  recognitionImage?: string;
}

interface BeanImportModalProps {
  showForm: boolean;
  onImport: (jsonData: string, options?: BeanImportOptions) => Promise<void>;
  onClose: () => void;
  /** 设置项，用于控制是否自动填充识图图片 */
  settings?: SettingsOptions;
}

interface ImportedBean {
  capacity?: number | string;
  remaining?: number | string;
  price?: number | string | null;
  [key: string]: unknown;
}

// 步骤类型定义
type ImportStep =
  'main' | 'json-input' | 'camera-preview' | 'recognizing' | 'multi-preview';

// 拍照和相册每批最多五张，并行识别。
const MAX_IMAGES = 5;

async function compressImageToBase64(file: File): Promise<string | null> {
  return processImageFile(file, {
    compression: BEAN_IMAGE_COMPRESSION_OPTIONS,
  }).catch(() => null);
}

function showUnmatchedRecognitionImageNotice() {
  showToast({
    type: 'info',
    title: '一图多豆，未自动加图，请手动选择',
    duration: 4000,
  });
}

// 单张图片的识别状态
interface ImageRecognitionState {
  file: File;
  previewUrl: string;
  status: 'pending' | 'processing' | 'success' | 'error';
}

function createPendingImage(file: File): ImageRecognitionState {
  return { file, previewUrl: URL.createObjectURL(file), status: 'pending' };
}

function RecognitionThumbnail({
  image,
  compact = false,
  busy,
  onRemove,
}: {
  image: ImageRecognitionState;
  compact?: boolean;
  busy: boolean;
  onRemove: (previewUrl: string) => void;
}) {
  const { status, previewUrl } = image;
  const handleRemove = useCallback(
    () => onRemove(previewUrl),
    [previewUrl, onRemove]
  );
  const StatusIcon = status === 'success' ? Check : X;
  return (
    <motion.div
      layout={compact}
      initial={compact ? { opacity: 0, scale: 0.94 } : false}
      animate={{ opacity: 1, scale: 1 }}
      className={`relative overflow-hidden bg-neutral-100 dark:bg-neutral-800 ${
        compact ? 'h-14 w-14 shrink-0 rounded-lg' : 'aspect-square rounded-2xl'
      } ${status === 'processing' ? 'ring-2 ring-neutral-400 ring-offset-1 dark:ring-neutral-500 dark:ring-offset-neutral-900' : ''}`}
    >
      <img
        src={previewUrl}
        alt="照片预览"
        className={`h-full w-full object-cover transition-[filter,transform] duration-200 ${
          status === 'error' ? 'brightness-50 grayscale' : ''
        }`}
      />
      {(status === 'success' || status === 'error') && (
        <div
          className={`absolute right-1 bottom-1 grid place-items-center rounded-full bg-neutral-900/80 text-white ${compact ? 'size-4' : 'size-5'}`}
        >
          <StatusIcon size={12} strokeWidth={3} />
        </div>
      )}
      {!busy && (
        <button
          type="button"
          aria-label="移除照片"
          onClick={handleRemove}
          className={`absolute grid size-5 place-items-center bg-neutral-900/60 text-white backdrop-blur-sm ${
            compact
              ? 'top-0 right-0 rounded-bl-lg'
              : 'top-1.5 right-1.5 rounded-full'
          }`}
        >
          <X size={12} strokeWidth={2.5} />
        </button>
      )}
    </motion.div>
  );
}

const ScanningOverlay: React.FC<{ imageUrl: string }> = ({ imageUrl }) => {
  return (
    <div className="relative w-full overflow-hidden rounded-3xl bg-neutral-900">
      {/* 背景图片 - 保持原始比例，变暗处理 */}
      <img
        src={imageUrl}
        alt="正在识别的图片"
        className="w-full rounded-3xl brightness-75"
        style={{ maxHeight: '50vh', objectFit: 'cover' }}
      />

      {/* 四角边框装饰 */}
      <div className="absolute inset-4">
        <CornerBorder position="top-left" />
        <CornerBorder position="top-right" />
        <CornerBorder position="bottom-left" />
        <CornerBorder position="bottom-right" />
      </div>

      {/* 扫描线效果 - 简洁的白色扫描线 */}
      <motion.div
        className="absolute right-0 left-0 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.6) 20%, rgba(255, 255, 255, 0.9) 50%, rgba(255, 255, 255, 0.6) 80%, transparent 100%)',
          boxShadow: '0 0 12px 2px rgba(255, 255, 255, 0.3)',
        }}
        initial={{ top: '0%' }}
        animate={{
          top: ['0%', '100%', '0%'],
        }}
        transition={{
          duration: 2,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
      />
    </div>
  );
};

const BeanImportModal: React.FC<BeanImportModalProps> = ({
  showForm,
  onImport,
  onClose,
  settings,
}) => {
  // 统一的复制功能
  const { copyText, failureDrawerProps } = useCopy({
    successMessage: '提示词已复制',
  });

  // 当前步骤
  const [currentStep, setCurrentStep] = useState<ImportStep>('main');
  // 识别中的图片 URL
  const [recognizingImageUrl, setRecognizingImageUrl] = useState<string | null>(
    null
  );
  // JSON 输入内容
  const [jsonInputValue, setJsonInputValue] = useState('');
  // 图片输入 ref
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraCaptureRef = useRef<symbol | null>(null);
  // JSON 输入框 ref
  const jsonTextareaRef = useRef<HTMLTextAreaElement>(null);
  // 多图选择状态
  const [selectedImages, setSelectedImages] = useState<ImageRecognitionState[]>(
    []
  );
  // 多图识别是否正在进行
  const [isMultiRecognizing, setIsMultiRecognizing] = useState(false);
  const [isCameraCapturing, setIsCameraCapturing] = useState(false);
  const [useSystemCamera, setUseSystemCamera] = useState(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        localStorage.getItem(SYSTEM_CAMERA_KEY) === '1'
      );
    } catch {
      return false;
    }
  });

  const {
    autoFillRecognitionImage,
    experimentalBeanRecognitionEnabled: recognitionEnabled,
    experimentalBeanRecognitionApiBaseUrl: apiBaseUrl,
    experimentalBeanRecognitionApiKey: apiKey,
    experimentalBeanRecognitionModel: model,
  } = settings ?? {};
  const baseRecognitionPrompt =
    settings?.experimentalBeanRecognitionPrompt?.trim() ||
    DEFAULT_BEAN_RECOGNITION_PROMPT;
  const fieldSettings = useMemo(
    () => ({
      beanFieldConfig: settings?.beanFieldConfig,
      showEstateField: settings?.showEstateField,
    }),
    [settings?.beanFieldConfig, settings?.showEstateField]
  );
  const effectiveRecognitionPrompt = useMemo(
    () => buildBeanRecognitionPrompt(baseRecognitionPrompt, fieldSettings),
    [baseRecognitionPrompt, fieldSettings]
  );

  const customRecognitionConfig: CustomBeanRecognitionConfig | undefined =
    useMemo(
      () =>
        recognitionEnabled
          ? {
              enabled: true,
              apiBaseUrl: apiBaseUrl || DEFAULT_BEAN_RECOGNITION_API_BASE_URL,
              apiKey: apiKey || '',
              model: model || '',
              prompt: baseRecognitionPrompt,
            }
          : undefined,
      [recognitionEnabled, apiBaseUrl, apiKey, model, baseRecognitionPrompt]
    );
  const isDrawerDismissible =
    currentStep !== 'camera-preview' && currentStep !== 'recognizing';

  useEffect(() => {
    return () => {
      cameraCaptureRef.current = null;
    };
  }, [showForm]);

  const resetImportState = useCallback(() => {
    cameraCaptureRef.current = null;
    setIsCameraCapturing(false);
    setCurrentStep('main');
    setJsonInputValue('');
    if (recognizingImageUrl) URL.revokeObjectURL(recognizingImageUrl);
    setRecognizingImageUrl(null);
    selectedImages.forEach(img => URL.revokeObjectURL(img.previewUrl));
    setSelectedImages([]);
    setIsMultiRecognizing(false);
  }, [recognizingImageUrl, selectedImages]);

  // 使用 modalHistory 管理 JSON 输入步骤的返回行为
  useModalHistory({
    id: 'bean-import-json-input',
    isOpen: showForm && currentStep === 'json-input',
    onClose: resetImportState,
  });

  // 使用 modalHistory 管理相机预览步骤的返回行为
  useModalHistory({
    id: 'bean-import-camera-preview',
    isOpen: showForm && currentStep === 'camera-preview',
    onClose: resetImportState,
  });

  // 使用 modalHistory 管理多图预览步骤的返回行为
  useModalHistory({
    id: 'bean-import-multi-preview',
    isOpen: showForm && currentStep === 'multi-preview',
    onClose: resetImportState,
  });

  // 确保字段为字符串类型
  const ensureStringFields = useCallback((item: ImportedBean): ImportedBean => {
    const result = { ...item };
    ['capacity', 'remaining', 'price'].forEach(field => {
      if (result[field] !== undefined && result[field] !== null) {
        result[field] = String(result[field]);
      }
    });
    return result;
  }, []);

  const handleImportData = useCallback(
    async (data: unknown, options?: BeanImportOptions) => {
      try {
        const isArray = Array.isArray(data);
        const dataArray = isArray ? data : [data];

        if (
          !dataArray.every(
            item =>
              typeof item === 'object' &&
              item !== null &&
              'name' in item &&
              typeof (item as Record<string, unknown>).name === 'string' &&
              ((item as Record<string, unknown>).name as string).trim() !== ''
          )
        ) {
          showToast({
            type: 'error',
            title: isArray ? '部分数据缺少咖啡豆名称' : '数据缺少咖啡豆名称',
          });
          return;
        }

        const normalizedData = normalizeCoffeeBeanPayloadForFieldConfig(
          dataArray,
          fieldSettings
        ) as ImportedBean[];

        const processedBeans = normalizedData.map(bean => ({
          ...ensureStringFields(bean),
          timestamp: Date.now(),
        }));

        await onImport(JSON.stringify(processedBeans), options);
        onClose();
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : '未知错误';
        showToast({ type: 'error', title: `添加失败: ${errorMessage}` });
      }
    },
    [ensureStringFields, fieldSettings, onImport, onClose]
  );

  // 进入 JSON 输入步骤
  const openJsonInput = useCallback((initialValue = '') => {
    setJsonInputValue(initialValue);
    setCurrentStep('json-input');
    // 等待动画完成后聚焦输入框
    setTimeout(() => {
      jsonTextareaRef.current?.focus();
    }, 300);
  }, []);

  // 处理输入入口：先尝试读取一次剪切板，无法识别再进入手动输入。
  const handleInputJSON = useCallback(async () => {
    try {
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText.trim()) {
        openJsonInput();
        return;
      }

      const { extractJsonFromText } = await import('@/lib/utils/jsonUtils');
      const beanData = extractJsonFromText(clipboardText);

      if (beanData) {
        await handleImportData(beanData);
      } else {
        openJsonInput();
      }
    } catch (_error) {
      openJsonInput();
    }
  }, [handleImportData, openJsonInput]);

  const recognizeSingleImage = useCallback(
    (file: File) =>
      recognizeBeanImage(
        file,
        undefined,
        customRecognitionConfig,
        fieldSettings
      ),
    [customRecognitionConfig, fieldSettings]
  );

  const handleRecognizeImageFile = useCallback(
    async (file: File) => {
      const imageUrl = URL.createObjectURL(file);
      setRecognizingImageUrl(imageUrl);
      setCurrentStep('recognizing');

      try {
        const beanData = await recognizeSingleImage(file);

        // Keep the source available for an explicit choice even with autofill off.
        const isSingleBean =
          !Array.isArray(beanData) ||
          (Array.isArray(beanData) && beanData.length === 1);
        const sourceImage = await compressImageToBase64(file);
        const prepared = prepareRecognizedBeanImages(beanData, {
          autoFillRecognitionImage,
          recognitionImage: sourceImage,
        });

        URL.revokeObjectURL(imageUrl);
        setRecognizingImageUrl(null);
        setCurrentStep('main');

        if (prepared.needsImageSelection) showUnmatchedRecognitionImageNotice();
        await handleImportData(prepared.data, {
          reviewBeforeSave: isSingleBean,
          recognitionImage: isSingleBean
            ? (sourceImage ?? undefined)
            : undefined,
        });
      } catch (error) {
        showToast({
          type: 'error',
          title: error instanceof Error ? error.message : '图片识别失败',
        });
        URL.revokeObjectURL(imageUrl);
        setRecognizingImageUrl(null);
        setCurrentStep('main');
      }
    },
    [handleImportData, recognizeSingleImage, autoFillRecognitionImage]
  );

  const processImageFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const validFiles: File[] = [];
      const rejected: string[] = [];
      for (const file of files.slice(0, MAX_IMAGES)) {
        try {
          validFiles.push(await readRecognitionSourceImage(file));
        } catch (error) {
          rejected.push(
            `${file.name}：${error instanceof Error ? error.message : '图片读取失败'}`
          );
        }
      }
      if (rejected.length) {
        showToast({ type: 'error', title: rejected.join('\n') });
      }
      if (!validFiles.length) return;

      if (files.length > MAX_IMAGES) {
        showToast({
          type: 'info',
          title: `最多选择 ${MAX_IMAGES} 张图片`,
        });
      }

      if (validFiles.length === 1) {
        await handleRecognizeImageFile(validFiles[0]);
      } else {
        setSelectedImages(validFiles.map(createPendingImage));
        setCurrentStep('multi-preview');
      }
    },
    [handleRecognizeImageFile]
  );

  const handleImageUpload = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (!files || files.length === 0) return;

      await processImageFiles(Array.from(files));

      // 清除文件输入，以便可以再次选择同一文件
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
    [processImageFiles]
  );

  const handleRemoveImage = useCallback(
    (previewUrl: string) => {
      URL.revokeObjectURL(previewUrl);
      const remaining = selectedImages.filter(
        img => img.previewUrl !== previewUrl
      );
      setSelectedImages(remaining);
      if (!remaining.length && currentStep !== 'camera-preview') {
        setCurrentStep('main');
      }
    },
    [currentStep, selectedImages]
  );

  const handleMultiRecognition = useCallback(async () => {
    if (selectedImages.length === 0) return;

    setIsMultiRecognizing(true);

    const successResults: Array<{
      data: unknown;
      imageBase64: string | null;
      needsImageSelection: boolean;
    }> = [];

    const processImage = async (img: ImageRecognitionState) => {
      const updateStatus = (status: ImageRecognitionState['status']) => {
        setSelectedImages(prev =>
          prev.map(item =>
            item.previewUrl === img.previewUrl ? { ...item, status } : item
          )
        );
      };
      updateStatus('processing');
      try {
        const [data, imageBase64] = await Promise.all([
          recognizeSingleImage(img.file),
          compressImageToBase64(img.file),
        ]);
        const prepared = prepareRecognizedBeanImages(data, {
          autoFillRecognitionImage,
          recognitionImage: imageBase64,
        });
        updateStatus('success');
        successResults.push({ ...prepared, imageBase64 });
      } catch {
        updateStatus('error');
      }
    };

    await Promise.all(selectedImages.map(processImage));
    setIsMultiRecognizing(false);

    const failedCount = selectedImages.length - successResults.length;

    if (successResults.length === 0) {
      showToast({ type: 'error', title: '图片处理失败，未添加咖啡豆' });
      return;
    }

    // Resolve each source before merging; completion order is not a photo match.
    const allBeanData: unknown[] = [];
    let needsImageSelection = false;
    for (const r of successResults) {
      needsImageSelection ||= r.needsImageSelection;
      if (Array.isArray(r.data)) allBeanData.push(...r.data);
      else if (r.data) allBeanData.push(r.data);
    }

    if (allBeanData.length === 0) {
      showToast({ type: 'error', title: '未能识别到咖啡豆信息' });
      return;
    }

    selectedImages.forEach(img => URL.revokeObjectURL(img.previewUrl));
    setSelectedImages([]);
    setCurrentStep('main');

    if (needsImageSelection) showUnmatchedRecognitionImageNotice();
    await handleImportData(allBeanData, {
      reviewBeforeSave: selectedImages.length === 1 && allBeanData.length === 1,
      recognitionImage:
        allBeanData.length === 1 && successResults.length === 1
          ? (successResults[0].imageBase64 ?? undefined)
          : undefined,
    });

    if (failedCount > 0) {
      showToast({
        type: 'info',
        title: needsImageSelection
          ? `${failedCount} 张失败，一图多豆的图片未自动添加`
          : `成功识别 ${successResults.length} 张，${failedCount} 张失败`,
      });
    }
  }, [
    selectedImages,
    recognizeSingleImage,
    handleImportData,
    autoFillRecognitionImage,
  ]);

  const handleUploadImageClick = useCallback(async () => {
    if (!shouldUseNativeGalleryPicker()) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const { files, errors } = await pickNativeGalleryImageFiles({
        limit: MAX_IMAGES,
        maxFileSizeBytes: MAX_RECOGNITION_SOURCE_BYTES,
      });
      if (errors.length) showToast({ type: 'error', title: errors.join('\n') });
      await processImageFiles(files);
    } catch (error) {
      if (isImageSelectionCancelled(error)) return;

      showToast({
        type: 'error',
        title: error instanceof Error ? error.message : '无法打开系统相册',
      });
    }
  }, [processImageFiles]);

  const capturePhoto = useCallback(
    async (takePhoto: () => Promise<File>) => {
      if (cameraCaptureRef.current || isMultiRecognizing) return false;

      if (selectedImages.length >= MAX_IMAGES) {
        showToast({ type: 'info', title: `最多保留 ${MAX_IMAGES} 张照片` });
        return false;
      }

      const capture = Symbol();
      cameraCaptureRef.current = capture;
      setIsCameraCapturing(true);

      try {
        const file = await readRecognitionSourceImage(await takePhoto());
        if (cameraCaptureRef.current !== capture) return false;
        const image = createPendingImage(file);
        setSelectedImages(prev => [...prev, image]);
        return true;
      } catch (error) {
        if (
          cameraCaptureRef.current !== capture ||
          isImageSelectionCancelled(error)
        ) {
          return false;
        }
        showToast({
          type: 'error',
          title: error instanceof Error ? error.message : '拍照失败',
        });
        return false;
      } finally {
        if (cameraCaptureRef.current === capture) {
          cameraCaptureRef.current = null;
          setIsCameraCapturing(false);
        }
      }
    },
    [isMultiRecognizing, selectedImages.length]
  );

  const isSystemCameraMode = useCallback(
    () =>
      !canUseNativeBeanCamera() && (useSystemCamera || !canUseWebViewfinder()),
    [useSystemCamera]
  );

  const captureSystemPhoto = useCallback(async () => {
    const captured = await capturePhoto(() => selectBrowserImage('camera'));
    if (captured) {
      setCurrentStep('multi-preview');
    }
  }, [capturePhoto]);

  const handleOpenCamera = useCallback(() => {
    if (isSystemCameraMode()) {
      void captureSystemPhoto();
      return;
    }
    setCurrentStep('camera-preview');
  }, [captureSystemPhoto, isSystemCameraMode]);

  const handleWebCameraFallback = useCallback(() => {
    setUseSystemCamera(true);
    try {
      localStorage.setItem(SYSTEM_CAMERA_KEY, '1');
    } catch {
      // 存储不可用时，本次会话内仍保持系统相机。
    }
    setCurrentStep(selectedImages.length ? 'multi-preview' : 'main');
    showToast({ type: 'info', title: '实时预览不可用，已切换为系统相机' });
  }, [selectedImages.length]);

  // 复制提示词 - 使用统一的 useCopy hook
  const handleCopyPrompt = useCallback(async () => {
    await copyText(effectiveRecognitionPrompt);
  }, [copyText, effectiveRecognitionPrompt]);

  // 提交 JSON 输入
  const handleSubmitJson = useCallback(async () => {
    if (!jsonInputValue.trim()) {
      showToast({ type: 'error', title: '请输入咖啡豆数据' });
      return;
    }

    try {
      const { extractJsonFromText } = await import('@/lib/utils/jsonUtils');
      const beanData = extractJsonFromText(jsonInputValue);

      if (beanData) {
        await handleImportData(beanData);
        setJsonInputValue('');
        setCurrentStep('main');
      } else {
        showToast({ type: 'error', title: '无法解析输入的数据' });
      }
    } catch (_error) {
      showToast({ type: 'error', title: '数据格式错误' });
    }
  }, [jsonInputValue, handleImportData]);

  const handleClose = useCallback(() => {
    if (!isDrawerDismissible) return;
    cameraCaptureRef.current = null;
    onClose();
  }, [isDrawerDismissible, onClose]);

  // 主界面内容
  const mainContent = (
    <>
      {/* 图标区域 */}
      <div className="mb-6 text-neutral-800 dark:text-neutral-200">
        <AddCircleIcon width={128} height={128} />
      </div>

      {/* 内容区域 */}
      <ActionDrawer.Content>
        <p className="text-neutral-500 dark:text-neutral-400">
          推荐使用
          <span className="text-neutral-800 dark:text-neutral-200">
            图片识别
          </span>
          添加咖啡豆，也可将图片和
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="mx-0.5 text-neutral-800 underline decoration-neutral-400 underline-offset-2 hover:opacity-80 dark:text-neutral-200"
          >
            提示词
          </button>
          发给 AI 生成 JSON 后粘贴导入。
        </p>
      </ActionDrawer.Content>

      {/* 操作按钮列表 */}
      <div className="flex flex-col gap-2">
        <motion.button
          whileTap={{ scale: 0.98 }}
          onClick={handleOpenCamera}
          disabled={isCameraCapturing}
          className="w-full rounded-full bg-neutral-100 px-4 py-3 text-left text-sm font-medium text-neutral-800 dark:bg-neutral-800 dark:text-white"
        >
          拍照识别咖啡豆
        </motion.button>
        <motion.button
          whileTap={{ scale: 0.98 }}
          onClick={handleUploadImageClick}
          disabled={isCameraCapturing}
          className="w-full rounded-full bg-neutral-100 px-4 py-3 text-left text-sm font-medium text-neutral-800 dark:bg-neutral-800 dark:text-white"
        >
          图片识别咖啡豆
        </motion.button>
        <motion.button
          whileTap={{ scale: 0.98 }}
          onClick={handleInputJSON}
          disabled={isCameraCapturing}
          className="w-full rounded-full bg-neutral-100 px-4 py-3 text-left text-sm font-medium text-neutral-800 dark:bg-neutral-800 dark:text-white"
        >
          输入 JSON
        </motion.button>
      </div>
    </>
  );

  // JSON 输入界面内容
  const jsonInputContent = (
    <>
      {/* 图标区域 */}
      <div className="mb-6 text-neutral-800 dark:text-neutral-200">
        <AddBoxIcon width={128} height={128} />
      </div>

      {/* 内容区域 */}
      <ActionDrawer.Content>
        <p className="text-neutral-500 dark:text-neutral-400">
          输入或粘贴
          <span className="text-neutral-800 dark:text-neutral-200">
            {' '}
            AI 生成或他人分享
          </span>
          的咖啡豆 JSON 数据，支持单个或批量导入。
        </p>
      </ActionDrawer.Content>

      {/* JSON 输入区域 */}
      <div className="flex flex-col gap-2">
        <textarea
          ref={jsonTextareaRef}
          value={jsonInputValue}
          onChange={e => setJsonInputValue(e.target.value)}
          placeholder='{"name": "咖啡豆名称", ...}'
          className="h-24 w-full resize-none rounded-2xl bg-neutral-100 px-4 py-3 text-sm text-neutral-800 placeholder:text-neutral-400 focus:ring-2 focus:ring-neutral-300 focus:outline-none dark:bg-neutral-800 dark:text-white dark:placeholder:text-neutral-500 dark:focus:ring-neutral-600"
        />
        <div className="flex gap-2">
          <motion.button
            whileTap={{ scale: 0.98 }}
            onClick={resetImportState}
            className="flex-1 rounded-full bg-neutral-100 px-4 py-3 text-sm font-medium text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
          >
            取消
          </motion.button>
          <motion.button
            whileTap={!jsonInputValue.trim() ? undefined : { scale: 0.98 }}
            onClick={handleSubmitJson}
            disabled={!jsonInputValue.trim()}
            className={`flex-1 rounded-full px-4 py-3 text-sm font-medium transition-colors ${
              jsonInputValue.trim()
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500'
            }`}
          >
            确认导入
          </motion.button>
        </div>
      </div>
    </>
  );

  const thumbnails = selectedImages.map(image => (
    <RecognitionThumbnail
      key={image.previewUrl}
      image={image}
      compact={currentStep === 'camera-preview'}
      busy={isCameraCapturing || isMultiRecognizing}
      onRemove={handleRemoveImage}
    />
  ));

  // 识别中界面内容
  const recognizingContent = (
    <>
      {/* 图片扫描区域 */}
      <div className="mb-6">
        {recognizingImageUrl && (
          <ScanningOverlay imageUrl={recognizingImageUrl} />
        )}
      </div>

      {/* 内容区域 */}
      <ActionDrawer.Content>
        <p className="text-neutral-500 dark:text-neutral-400">
          正在
          <span className="text-neutral-800 dark:text-neutral-200">
            识别咖啡豆信息
          </span>
          ，请稍候...
        </p>
      </ActionDrawer.Content>
    </>
  );

  // 多图预览界面内容
  const multiPreviewContent = (
    <>
      {/* 图片网格预览 */}
      <div className="mb-6">
        <div className="grid grid-cols-3 gap-3">{thumbnails}</div>
      </div>

      {/* 内容区域 */}
      <ActionDrawer.Content>
        {isMultiRecognizing ? (
          <p className="text-neutral-500 dark:text-neutral-400">
            正在识别
            <span className="text-neutral-800 dark:text-neutral-200">
              {' '}
              {selectedImages.filter(i => i.status === 'success').length}/
              {selectedImages.length}{' '}
            </span>
            张图片...
          </p>
        ) : (
          <p className="text-neutral-500 dark:text-neutral-400">
            已选择
            <span className="text-neutral-800 dark:text-neutral-200">
              {' '}
              {selectedImages.length}{' '}
            </span>
            {selectedImages.length > 1 ? '张，批量导入不进入编辑' : '张'}
          </p>
        )}
      </ActionDrawer.Content>

      {/* 操作按钮 */}
      <div className="flex gap-2">
        <motion.button
          whileTap={isMultiRecognizing ? undefined : { scale: 0.98 }}
          onClick={resetImportState}
          disabled={isMultiRecognizing}
          className={`flex-1 rounded-full px-3 py-3 text-sm font-medium transition-colors ${
            isMultiRecognizing
              ? 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500'
              : 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-white'
          }`}
        >
          取消
        </motion.button>
        {isSystemCameraMode() && selectedImages.length < MAX_IMAGES && (
          <motion.button
            whileTap={
              isMultiRecognizing || isCameraCapturing
                ? undefined
                : { scale: 0.98 }
            }
            onClick={captureSystemPhoto}
            disabled={isMultiRecognizing || isCameraCapturing}
            className="flex-1 rounded-full bg-neutral-100 px-3 py-3 text-sm font-medium text-neutral-800 transition-colors disabled:opacity-40 dark:bg-neutral-800 dark:text-white"
          >
            继续拍照
          </motion.button>
        )}
        <motion.button
          whileTap={isMultiRecognizing ? undefined : { scale: 0.98 }}
          onClick={handleMultiRecognition}
          disabled={isMultiRecognizing || isCameraCapturing}
          className={`flex-1 rounded-full px-3 py-3 text-sm font-medium transition-colors ${
            isMultiRecognizing
              ? 'bg-neutral-200 text-neutral-500 dark:bg-neutral-700 dark:text-neutral-400'
              : 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
          }`}
        >
          {isMultiRecognizing ? '识别中...' : '开始识别'}
        </motion.button>
      </div>
    </>
  );

  // 根据步骤渲染内容
  const renderContent = () => {
    switch (currentStep) {
      case 'recognizing':
        return recognizingContent;
      case 'json-input':
        return jsonInputContent;
      case 'camera-preview': {
        if (!showForm) return null;
        if (canUseNativeBeanCamera()) {
          return (
            <NativeBeanCamera
              photoCount={selectedImages.length}
              canCapture={selectedImages.length < MAX_IMAGES}
              busy={isCameraCapturing || isMultiRecognizing}
              onCapture={capturePhoto}
              onCancel={resetImportState}
              onRecognize={handleMultiRecognition}
            >
              {thumbnails}
            </NativeBeanCamera>
          );
        }
        return (
          <WebBeanCamera
            photoCount={selectedImages.length}
            canCapture={selectedImages.length < MAX_IMAGES}
            busy={isCameraCapturing || isMultiRecognizing}
            onCapture={capturePhoto}
            onCancel={resetImportState}
            onRecognize={handleMultiRecognition}
            onFallback={handleWebCameraFallback}
          >
            {thumbnails}
          </WebBeanCamera>
        );
      }
      case 'multi-preview':
        return multiPreviewContent;
      default:
        return mainContent;
    }
  };

  return (
    <>
      <ActionDrawer
        isOpen={showForm}
        onClose={handleClose}
        onExitComplete={resetImportState}
        historyId="bean-import"
        dismissible={isDrawerDismissible}
      >
        <ActionDrawer.Switcher activeKey={currentStep}>
          {renderContent()}
        </ActionDrawer.Switcher>
      </ActionDrawer>

      {/* 隐藏的文件输入 - 支持多选 */}
      <input
        ref={fileInputRef}
        type="file"
        accept={STILL_IMAGE_ACCEPT}
        multiple
        className="hidden"
        onChange={handleImageUpload}
      />

      {/* 复制失败抽屉 */}
      <CopyFailureDrawer {...failureDrawerProps} />
    </>
  );
};

export default BeanImportModal;
