import Image from 'next/image';
import { Plus } from 'lucide-react';

export default function RecognitionImageButton({
  recognitionImage,
  onSelect,
}: {
  recognitionImage: string;
  onSelect: (image: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(recognitionImage)}
      className="group relative h-16 w-16 shrink-0 overflow-hidden rounded bg-neutral-200/40 transition-colors dark:bg-neutral-800/60"
      title="使用识别图片作为正面"
    >
      <Image
        src={recognitionImage}
        alt="识别图片"
        className="object-cover"
        fill
        sizes="64px"
      />
      <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-colors group-hover:bg-black/40">
        <Plus className="h-6 w-6 text-white drop-shadow-md" />
      </div>
    </button>
  );
}
