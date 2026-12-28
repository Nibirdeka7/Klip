import type {InputHTMLAttributes} from 'react';

import {cn} from '@/lib/cn';

export function Input({className, ...props}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-lg border border-white/[0.09] bg-[#0C0C0E] px-3 text-[13.5px] text-[#EDEDED] placeholder:text-zinc-600 transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-white/[0.15] focus:border-white/25 focus:ring-2 focus:ring-white/[0.06] focus:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
