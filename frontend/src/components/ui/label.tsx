import type {LabelHTMLAttributes} from 'react';

import {cn} from '@/lib/cn';

export function Label({className, ...props}: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-[12.5px] font-medium text-zinc-400', className)} {...props} />;
}
