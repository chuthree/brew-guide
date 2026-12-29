'use client';

import React from 'react';
import { Plus } from 'lucide-react';
import { AddNoteButtonProps } from '../types';
import BottomActionBar from '@/components/layout/BottomActionBar';

const AddNoteButton: React.FC<AddNoteButtonProps> = ({ onAddNote }) => {
  return (
    <BottomActionBar
      buttons={[
        {
          icon: <Plus className="h-3.5 w-3.5" strokeWidth={2} />,
          text: '手动添加',
          onClick: () => onAddNote(),
        },
      ]}
    />
  );
};

export default AddNoteButton;
