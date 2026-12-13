import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { EquipmentSave, EquipmentEditor } from '@/lib/equipment/catalog';
import CustomEquipmentForm, {
  CustomEquipmentFormHandle,
  EquipmentFormDrawerChrome,
} from './CustomEquipmentForm';
import PageStackDrawer, {
  useDrawerPageStack,
} from '@/components/common/ui/PageStackDrawer';
import { modalHistory } from '@/lib/navigation/modalHistory';

interface CustomEquipmentFormModalProps {
  editor: EquipmentEditor | null;
  onClose: () => void;
  onSave: (command: EquipmentSave) => Promise<void>;
  onImport: () => void;
}

const CustomEquipmentFormModal: React.FC<CustomEquipmentFormModalProps> = ({
  editor,
  onClose,
  onSave,
  onImport,
}) => {
  const showForm = editor !== null;
  const editing = editor?.kind === 'edit';
  const formRef = useRef<CustomEquipmentFormHandle>(null);
  const defaultDrawerChrome = useMemo<EquipmentFormDrawerChrome>(
    () => ({
      title: editing ? '编辑器具' : '添加器具',
      doneDisabled: false,
      canGoBack: false,
    }),
    [editing]
  );
  const formContextKey = editing
    ? editor.original.id
    : (editor?.kind ?? 'closed');
  const [drawerChromeState, setDrawerChromeState] = useState(() => ({
    key: formContextKey,
    chrome: defaultDrawerChrome,
  }));
  const drawerChrome =
    drawerChromeState.key === formContextKey
      ? drawerChromeState.chrome
      : defaultDrawerChrome;
  const handleChromeChange = useCallback(
    (chrome: EquipmentFormDrawerChrome) => {
      setDrawerChromeState({ key: formContextKey, chrome });
    },
    [formContextKey]
  );
  const resetDrawerChrome = useCallback(() => {
    setDrawerChromeState({
      key: `closed-${formContextKey}`,
      chrome: defaultDrawerChrome,
    });
  }, [defaultDrawerChrome, formContextKey]);

  const pageStack = useDrawerPageStack<'form' | 'equipment-picker'>(
    'form',
    showForm,
    'equipment-form',
    onClose
  );

  // 处理关闭 - 使用统一历史栈
  const handleClose = () => {
    resetDrawerChrome();
    modalHistory.back();
  };

  const isEquipmentPickerPage = pageStack.currentPage === 'equipment-picker';

  const headerTitle = useMemo(() => {
    if (isEquipmentPickerPage) return '选择器具';
    return drawerChrome.title;
  }, [drawerChrome.title, isEquipmentPickerPage]);

  const canGoBack = isEquipmentPickerPage || Boolean(drawerChrome.canGoBack);

  const doneDisabled = isEquipmentPickerPage
    ? false
    : Boolean(drawerChrome.doneDisabled);

  const handleBack = () => {
    if (isEquipmentPickerPage) {
      pageStack.back();
      return;
    }

    formRef.current?.back();
  };

  const handleDone = () => {
    if (isEquipmentPickerPage) {
      pageStack.back();
      return;
    }

    formRef.current?.done();
  };

  return (
    <PageStackDrawer
      isOpen={showForm}
      dismissible={false}
      title={headerTitle}
      activeKey={`${pageStack.currentPage}-${drawerChrome.key || 'form'}`}
      canGoBack={canGoBack}
      doneDisabled={doneDisabled}
      onCancel={handleClose}
      onBack={handleBack}
      onDone={handleDone}
      historyId="equipment-form"
    >
      {showForm && (
        <CustomEquipmentForm
          ref={formRef}
          key={formContextKey}
          activeDrawerPage={pageStack.currentPage}
          onOpenEquipmentPicker={() => pageStack.push('equipment-picker')}
          onChromeChange={handleChromeChange}
          editor={editor}
          onImport={editor.kind === 'create' ? onImport : undefined}
          onSave={async command => {
            await onSave(command);
            resetDrawerChrome();
            onClose();
          }}
          onCancel={handleClose}
        />
      )}
    </PageStackDrawer>
  );
};

export default CustomEquipmentFormModal;
