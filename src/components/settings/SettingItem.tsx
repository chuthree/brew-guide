import React from 'react';
import { LucideIcon, ChevronRight } from 'lucide-react';
import SettingToggle from './atomic/SettingToggle';

export interface SettingItemData {
  icon?: LucideIcon;
  label: string;
  settingId?: string;
  value?: string;
  placeholder?: string;
  onClick?: () => void;
  expandedContent?: React.ReactNode;
  isExpanded?: boolean;
  editable?: boolean;
  onSave?: (value: string) => void;
  type?: 'default' | 'switch';
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  description?: string;
}

interface SettingGroupProps {
  items: SettingItemData[];
  className?: string;
  paddingClass?: string;
  activeSettingId?: string | null;
  highlightedSettingId?: string | null;
  dimUnselectedItems?: boolean;
}

/**
 * 设置分组组件 - 符合 iOS 设计规范
 * 分割线从文字开始位置到右边缘，不包含左侧图标区域
 */
const SettingGroup: React.FC<SettingGroupProps> = ({
  items,
  className = '',
  paddingClass = 'px-6',
  activeSettingId = null,
  highlightedSettingId = null,
  dimUnselectedItems = false,
}) => {
  return (
    <div className={`${paddingClass} pb-5 ${className}`}>
      <div className="setting-surface overflow-hidden bg-neutral-100 dark:bg-neutral-800/40">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          const {
            isExpanded,
            expandedContent,
            editable,
            onSave,
            placeholder,
            type,
            checked,
            onChange,
            description,
          } = item;
          const isSwitch = type === 'switch';
          const Container = editable || isSwitch ? 'div' : 'button';
          const isHighlighted =
            !!item.settingId &&
            (item.settingId === highlightedSettingId ||
              (dimUnselectedItems && item.settingId === activeSettingId));
          const shouldDim =
            dimUnselectedItems &&
            !!activeSettingId &&
            !!item.settingId &&
            item.settingId !== activeSettingId;

          return (
            <div
              key={`${item.label}-${index}`}
              data-setting-row={isExpanded ? undefined : ''}
            >
              <Container
                onClick={!editable && !isSwitch ? item.onClick : undefined}
                className={`flex w-full items-stretch pr-3.5 pl-[7px] text-sm font-medium text-neutral-800 transition-[background-color,opacity] duration-200 dark:text-neutral-200 ${
                  !editable && !isSwitch ? 'cursor-pointer' : ''
                } ${isHighlighted ? 'bg-neutral-200/70 dark:bg-neutral-700/45' : 'bg-transparent'} ${shouldDim ? 'opacity-50' : 'opacity-100'}`}
              >
                <div
                  className={`flex items-center pr-[7px] ${!item.icon ? 'opacity-0' : ''}`}
                >
                  <div className="flex size-7 items-center justify-center rounded-md bg-neutral-200/30 dark:bg-neutral-700/10">
                    {item.icon && (
                      <item.icon className="stroke-1.4 size-4 stroke-[1.5px] text-neutral-600 dark:text-neutral-300" />
                    )}
                  </div>
                </div>
                <div
                  className={`setting-row-body flex min-w-0 flex-1 items-center justify-between gap-4 ${
                    !isLast && !isExpanded ? 'setting-divider' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-col items-start gap-0.5">
                    <span className="max-w-full leading-5 wrap-anywhere">
                      {item.label}
                    </span>
                    {description && (
                      <span className="max-w-full text-xs font-normal wrap-anywhere text-neutral-400 dark:text-neutral-500">
                        {description}
                      </span>
                    )}
                  </div>
                  {editable ? (
                    <div
                      contentEditable
                      suppressContentEditableWarning
                      onBlur={e => onSave?.(e.currentTarget.textContent || '')}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      data-placeholder={placeholder}
                      className="setting-control max-w-[50%] min-w-0 cursor-text text-right text-sm wrap-anywhere text-neutral-600 outline-none empty:before:text-neutral-400 empty:before:content-[attr(data-placeholder)] dark:text-neutral-300 dark:empty:before:text-neutral-500"
                      style={{ minHeight: '1.25em' }}
                    >
                      {item.value}
                    </div>
                  ) : isSwitch ? (
                    <SettingToggle
                      ariaLabel={item.label}
                      checked={checked || false}
                      onChange={onChange || (() => {})}
                    />
                  ) : (
                    <div className="flex max-w-[60%] min-w-0 items-center gap-2">
                      {item.value && (
                        <span className="text-sm wrap-anywhere text-neutral-400 dark:text-neutral-500">
                          {item.value}
                        </span>
                      )}
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 text-neutral-400/60 transition-transform duration-200 ${
                          isExpanded ? 'rotate-90' : ''
                        }`}
                      />
                    </div>
                  )}
                </div>
              </Container>

              {/* 展开内容区域 */}
              <div
                inert={!isExpanded}
                className={`grid transition-all duration-300 ease-in-out ${
                  isExpanded
                    ? 'grid-rows-[1fr] opacity-100'
                    : 'grid-rows-[0fr] opacity-0'
                }`}
              >
                <div className="overflow-hidden">
                  {expandedContent && (
                    <div className="relative">
                      {expandedContent}
                      {!isLast && (
                        <div className="ml-[42px] border-b border-black/5 dark:border-white/5" />
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default SettingGroup;
