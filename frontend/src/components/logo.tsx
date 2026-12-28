import Link from 'next/link';

import {cn} from '@/lib/cn';

export function LogoMark({className}: {className?: string}) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      className={cn('size-6 shrink-0', className)}
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="25"
        height="25"
        rx="6"
        fill="#111113"
        stroke="rgba(255, 255, 255, 0.16)"
        strokeWidth="1.5"
      />
      <path d="M9.5 7.5L18.5 12.7L9.5 15.6V7.5Z" fill="#FAFAFA" />
      <path d="M9.5 16.9L20.5 13.4L9.5 20.5V16.9Z" fill="#FAFAFA" fillOpacity="0.72" />
    </svg>
  );
}

export function Logo({
  href = '/dashboard',
  className,
}: {
  href?: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn('inline-flex items-center gap-2 focus-visible:outline-none', className)}
    >
      <LogoMark />
      <span className="text-[16px] font-semibold tracking-[-0.04em] text-[#FAFAFA]">klip</span>
    </Link>
  );
}
