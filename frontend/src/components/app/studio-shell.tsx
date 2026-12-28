'use client';

import {
  Film,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import Link from 'next/link';
import {usePathname, useRouter} from 'next/navigation';
import {useEffect, useState, type ReactNode} from 'react';

import {Logo} from '@/components/logo';
import {Button} from '@/components/ui/button';
import {authClient} from '@/lib/auth-client';
import {cn} from '@/lib/cn';

const NAV_GROUPS = [
  {
    label: 'Media',
    items: [
      {href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard},
      {href: '/library', label: 'Library', icon: Film},
      {href: '/upload', label: 'Upload', icon: Upload},
    ],
  },
  {
    label: 'Developer',
    items: [
      {href: '/webhooks', label: 'Webhooks', icon: Webhook},
      {href: '/api-keys', label: 'API Keys', icon: KeyRound},
    ],
  },
];

const ROUTE_META: Array<{
  match: (p: string) => boolean;
  title: string;
  showUploadCta?: boolean;
}> = [
  {match: (p) => p === '/dashboard', title: 'Dashboard', showUploadCta: true},
  {match: (p) => p === '/library', title: 'Library', showUploadCta: true},
  {match: (p) => p === '/upload', title: 'Upload'},
  {match: (p) => p.startsWith('/videos/'), title: 'Video', showUploadCta: true},
  {match: (p) => p === '/webhooks', title: 'Webhooks'},
  {match: (p) => p === '/api-keys', title: 'API Keys'},
];

export function StudioShell({children}: {children: ReactNode}) {
  const router = useRouter();
  const pathname = usePathname();
  const {data, isPending} = authClient.useSession();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!isPending && !data) router.replace('/sign-in');
  }, [isPending, data, router]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  async function signOut() {
    await authClient.signOut();
    router.replace('/sign-in');
    router.refresh();
  }

  const routeInfo: {title: string; showUploadCta?: boolean} =
    ROUTE_META.find((r) => r.match(pathname)) ?? {title: 'Klip'};
  const userEmail = data?.user.email ?? '';
  const userName = data?.user.name ?? '';
  const initial = (userName || userEmail || 'K').charAt(0).toUpperCase();

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0C0C0E]">
      <div className="flex h-13 items-center justify-between border-b border-white/[0.07] px-4">
        <Logo />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.05] hover:text-[#EDEDED] lg:hidden"
          aria-label="Close navigation"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-[0.06em] text-zinc-500 uppercase">
              {group.label}
            </p>
            {group.items.map(({href, label, icon: Icon}) => {
              const active =
                pathname === href || (href === '/library' && pathname.startsWith('/videos/'));
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
                    active
                      ? 'bg-white/[0.07] text-[#EDEDED]'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
                  )}
                >
                  <Icon
                    className={cn('size-4 shrink-0', active ? 'text-[#EDEDED]' : 'text-zinc-500')}
                    strokeWidth={1.75}
                  />
                  <span>{label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-white/[0.07] p-3">
        <div className="flex items-center gap-2.5 px-1.5 py-1">
          <div className="grid size-[26px] shrink-0 place-items-center rounded-full border border-white/[0.12] bg-white/[0.05] font-mono text-[11px] font-medium text-[#EDEDED]">
            {initial}
          </div>
          <p className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-400">
            {userEmail || 'Loading…'}
          </p>
          <button
            type="button"
            onClick={signOut}
            title="Sign out"
            aria-label="Sign out"
            className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-white/[0.05] hover:text-[#EDEDED]"
          >
            <LogOut className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh bg-[#09090B] text-[#EDEDED]">
      {/* Desktop fixed sidebar */}
      <aside className="hidden w-[224px] shrink-0 border-r border-white/[0.07] lg:fixed lg:inset-y-0 lg:left-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[224px] border-r border-white/[0.07] bg-[#0C0C0E]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[224px]">
        <header className="sticky top-0 z-30 flex h-13 items-center justify-between border-b border-white/[0.07] bg-[#09090B]/80 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-white/[0.09] bg-[#111113] p-1.5 text-zinc-400 hover:border-white/[0.16] hover:text-[#EDEDED] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="size-4" strokeWidth={1.75} />
            </button>
            <span className="text-[13.5px] font-medium tracking-[-0.01em] text-[#EDEDED]">
              {routeInfo.title}
            </span>
          </div>

          {routeInfo.showUploadCta && (
            <Link href="/upload">
              <Button size="sm" className="h-8 px-3 text-[13px]">
                <Upload className="size-3.5" strokeWidth={1.75} />
                Upload video
              </Button>
            </Link>
          )}
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
