'use client';

import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { equipmentDraft, type EquipmentDraft } from '@/lib/equipment/catalog';
import { type CustomEquipment, type Method } from '@/lib/core/config';
import { showToast } from '@/components/common/feedback/LightToast';

export interface EquipmentImportFilePickerHandle {
  open: () => void;
}

interface EquipmentImportFilePickerProps {
  onImport: (equipment: EquipmentDraft, methods?: Method[]) => void;
  existingEquipments?: CustomEquipment[];
}

const EquipmentImportFilePicker = forwardRef<
  EquipmentImportFilePickerHandle,
  EquipmentImportFilePickerProps
>(({ onImport, existingEquipments = [] }, ref) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);

  const processImportData = useCallback(
    async (jsonText: string) => {
      setIsImporting(true);

      try {
        const { extractJsonFromText } = await import('@/lib/utils/jsonUtils');
        const data = extractJsonFromText(jsonText);

        if (!data) {
          throw new Error('无效的导入数据格式');
        }

        const exportData = data as {
          equipment?: CustomEquipment;
          methods?: Method[];
        };

        if (!exportData.equipment) {
          throw new Error('无效的器具导出文件格式，缺少equipment字段');
        }

        const existingEquipment = existingEquipments.find(
          equipment => equipment.name === exportData.equipment?.name
        );

        if (existingEquipment) {
          throw new Error(
            `已存在同名器具"${exportData.equipment.name}"，请修改后再导入`
          );
        }

        onImport(equipmentDraft(exportData.equipment), exportData.methods);

        showToast({
          type: 'success',
          title: '已填入器具信息，保存后完成导入',
          duration: 2000,
        });
      } catch (error) {
        showToast({
          type: 'error',
          title: (error as Error).message || '导入失败',
          duration: 3000,
        });
      } finally {
        setIsImporting(false);
      }
    },
    [existingEquipments, onImport]
  );

  const handleFile = useCallback(
    (file: File) => {
      if (!file.name.endsWith('.json') && file.type !== 'application/json') {
        showToast({
          type: 'error',
          title: '请选择JSON文件',
          duration: 3000,
        });
        return;
      }

      const reader = new FileReader();
      reader.onload = event => {
        const text = event.target?.result;
        if (typeof text === 'string') {
          void processImportData(text);
          return;
        }

        showToast({
          type: 'error',
          title: '读取文件失败，请重试',
          duration: 3000,
        });
      };
      reader.onerror = () => {
        setIsImporting(false);
        showToast({
          type: 'error',
          title: '读取文件失败，请重试',
          duration: 3000,
        });
      };
      reader.readAsText(file);
    },
    [processImportData]
  );

  const open = useCallback(() => {
    if (isImporting) return;
    fileInputRef.current?.click();
  }, [isImporting]);

  useImperativeHandle(ref, () => ({ open }), [open]);

  const handleFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';

      if (file) {
        handleFile(file);
      }
    },
    [handleFile]
  );

  return (
    <input
      ref={fileInputRef}
      type="file"
      accept=".json,application/json"
      onChange={handleFileChange}
      className="hidden"
      aria-hidden="true"
      tabIndex={-1}
    />
  );
});

EquipmentImportFilePicker.displayName = 'EquipmentImportFilePicker';

export default EquipmentImportFilePicker;
