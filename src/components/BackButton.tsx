import { ArrowLeft } from 'lucide-react';

interface BackButtonProps {
  onClick: () => void;
  className?: string;
  label?: string;
  disabled?: boolean;
}

export function BackButton({ onClick, className = '', label = 'Kembali', disabled = false }: BackButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-[#eaded8] bg-white/90 px-3 text-sm font-semibold text-[#5d4d49] shadow-sm transition-colors hover:bg-[#fff2f5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a6425d] disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      <ArrowLeft size={18} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
