import type {ReactNode} from 'react';

import {Logo} from '@/components/logo';
import {Card} from '@/components/ui/card';

export default function AuthLayout({children}: {children: ReactNode}) {
  return (
    <div className="grid min-h-dvh place-items-center bg-[#09090B] px-4 py-12">
      <div className="flex w-full max-w-[380px] flex-col gap-6">
        <div className="flex justify-center">
          <Logo href="/" />
        </div>
        <Card className="border-white/[0.08] bg-[#111113] p-6">{children}</Card>
      </div>
    </div>
  );
}
