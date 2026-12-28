import type {HTMLAttributes} from 'react';

import {cn} from '@/lib/cn';

export function Card({className, ...props}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-xl border border-white/[0.07] bg-[#111113] p-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)] transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
        className,
      )}
      {...props}
    />
  );
}
