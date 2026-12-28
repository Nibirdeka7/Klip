import {cva, type VariantProps} from 'class-variance-authority';
import type {ButtonHTMLAttributes} from 'react';

import {cn} from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20 disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none active:scale-[0.98]',
  {
    variants: {
      variant: {
        primary: 'bg-[#FAFAFA] text-[#09090B] hover:bg-[#E4E4E7] border border-transparent',
        secondary:
          'bg-[#141416] text-[#EDEDED] border border-white/[0.10] hover:bg-[#1C1C1F] hover:border-white/[0.16] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]',
        ghost:
          'text-zinc-400 hover:bg-white/[0.05] hover:text-[#EDEDED] border border-transparent',
        'ghost-danger':
          'text-zinc-400 hover:text-red-400 hover:bg-red-500/10 border border-transparent',
        danger:
          'border border-red-500/30 bg-red-500/15 text-red-300 hover:bg-red-500/25 hover:border-red-500/45',
      },
      size: {
        sm: 'h-8 px-3 text-[13px]',
        md: 'h-9 px-3.5 text-[13.5px]',
        lg: 'h-10 px-4 text-sm',
        icon: 'size-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({className, variant, size, ...props}: ButtonProps) {
  return <button className={cn(buttonVariants({variant, size, className}))} {...props} />;
}
