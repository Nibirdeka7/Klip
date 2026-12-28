import type {ReactNode} from 'react';

import {StudioShell} from '@/components/app/studio-shell';

export default function AppLayout({children}: {children: ReactNode}) {
  return <StudioShell>{children}</StudioShell>;
}
