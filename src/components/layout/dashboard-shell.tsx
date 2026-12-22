'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import {
  LayoutDashboard,
  Dog,
  Ticket,
  CalendarDays,
  Inbox,
  UserPlus,
  Users,
  Database,
  ClipboardCheck,
  Sparkles,
  Settings,
  LogOut,
  ChevronRight,
  ChevronLeft,
  Activity,
  ListTodo,
  Rss,
  Calculator,
  Receipt,
  Building2,
  Trophy,
} from 'lucide-react';
import { isUuid } from '@/lib/slugify';
import { cn } from '@/lib/utils';
import { getInitials } from '@/lib/user-utils';
import { getBreadcrumbs } from '@/lib/nav-utils';
import { demoFeatureOn } from '@/lib/demo-features';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import { RoleSwitcher, RoleSwitcherCompact } from '@/components/layout/role-switcher';

interface DashboardShellProps {
  user: {
    name?: string | null;
    email?: string | null;
    image?: string | null;
    role?: string;
  };
  children: React.ReactNode;
}

const personalNavItems = [
  { href: '/dashboard', label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard },
  { href: '/dogs', label: 'My Dogs', mobileLabel: 'Dogs', icon: Dog },
  { href: '/entries', label: 'My Entries', mobileLabel: 'Entries', icon: Ticket },
  { href: '/browse', label: 'Find a Show', mobileLabel: 'Shows', icon: CalendarDays },
  // Sidebar only — the phone's bottom bar has no room for a sixth tab; on a
  // phone the "Live now" banner on Home and Shows takes people to results.
  { href: '/results', label: 'Results', mobileLabel: 'Results', icon: Trophy, sidebarOnly: true },
  { href: '/feed', label: 'My Feed', mobileLabel: 'Feed', icon: Rss },
];

const adminNavItems = [
  { href: '/admin', label: 'Overview', mobileLabel: 'Admin', icon: Activity },
  { href: '/admin/shows', label: 'All Shows', mobileLabel: 'Shows', icon: CalendarDays },
  ...(demoFeatureOn('clubsToContact')
    ? [{ href: '/admin/prospects', label: 'Clubs to contact', mobileLabel: 'Clubs', icon: Building2 }]
    : []),
  { href: '/admin/users', label: 'Users', mobileLabel: 'Users', icon: Users },
  { href: '/feedback', label: 'Feedback', mobileLabel: 'Feedback', icon: Inbox },
  { href: '/backlog', label: 'Backlog', mobileLabel: 'Backlog', icon: ListTodo },
  { href: '/admin/applications', label: 'Applications', mobileLabel: 'Apps', icon: ClipboardCheck },
  { href: '/admin/invitations', label: 'Invitations', mobileLabel: 'Invites', icon: UserPlus },
  { href: '/admin/reference-data', label: 'Reference Data', mobileLabel: 'Ref Data', icon: Database },
  { href: '/admin/calculator', label: 'Calculator', mobileLabel: 'Calc', icon: Calculator },
  { href: '/admin/invoices', label: 'Invoices', mobileLabel: 'Invoices', icon: Receipt },
];

/** Mobile bottom bar: admin uses same items as sidebar (scrollable if needed) */
const adminMobileItems = adminNavItems;

// Paths that are "top-level" — no back button shown
const rootPaths = new Set([
  '/dashboard', '/dogs', '/entries', '/browse', '/feed', '/settings', '/apply',
  '/admin', '/admin/shows', '/admin/users', '/admin/applications', '/admin/invitations', '/admin/reference-data', '/admin/calculator', '/admin/invoices', '/admin/prospects',
  '/feedback', '/backlog',
]);

function getParentPath(pathname: string): string | null {
  if (rootPaths.has(pathname)) return null;
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length <= 1) return null;
  return '/' + segments.slice(0, -1).join('/');
}

function getMobileTitle(pathname: string): string | null {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length <= 1) return null;
  const last = segments[segments.length - 1];
  if (isUuid(last)) return null;
  if (last === 'new') return 'Add New';
  if (last === 'edit') return 'Edit';
  return last.charAt(0).toUpperCase() + last.slice(1).replace(/-/g, ' ');
}

export function DashboardShell({ user, children }: DashboardShellProps) {
  const pathname = usePathname() ?? '/dashboard';
  const breadcrumbs = getBreadcrumbs(pathname);
  const parentPath = getParentPath(pathname);
  const mobileTitle = getMobileTitle(pathname);
  const isAdmin = user.role === 'admin';
  const activeTabRef = useRef<HTMLAnchorElement | null>(null);
  // Keep the admin's current tab in view on the scrolling phone bar.
  // Admin only: the exhibitor bar does not scroll, so it must not be asked to.
  useEffect(() => {
    if (!isAdmin) return;
    activeTabRef.current?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [pathname, isAdmin]);

  return (
    <div className="flex min-h-screen overflow-x-clip">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r bg-sidebar md:flex md:flex-col sticky top-0 h-screen overflow-y-auto">
        {/* Sidebar header */}
        <div className="flex h-[4.5rem] items-center gap-3 border-b px-5">
          <Link href="/" className="font-serif text-[1.375rem] font-bold tracking-tight text-primary">
            Remi
          </Link>
        </div>

        {/* User info + role switcher */}
        <div className="border-b px-5 py-4 space-y-3">
          <div className="flex items-center gap-3">
            <Avatar size="sm">
              <AvatarImage src={user.image ?? undefined} />
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {getInitials(user.name, user.email)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[0.9375rem] font-medium">{user.name ?? 'User'}</p>
              <p className="truncate text-sm text-muted-foreground">{user.email}</p>
            </div>
          </div>
          {(user.role === 'secretary' || user.role === 'admin' || user.role === 'steward') && (
            <RoleSwitcher activeView="exhibitor" showSteward={user.role === 'steward' || user.role === 'secretary' || user.role === 'admin'} />
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 space-y-1 p-3">
          {user.role === 'admin' ? (
            adminNavItems.map((item) => {
              const isActive =
                item.href === '/admin'
                  ? pathname === '/admin'
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-3 text-[0.9375rem] font-medium transition-colors',
                    isActive
                      ? 'bg-sidebar-accent text-sidebar-primary'
                      : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                  )}
                >
                  <item.icon className="size-5" />
                  {item.label}
                </Link>
              );
            })
          ) : (
            <>
              {personalNavItems.map((item) => {
                const isActive =
                  pathname === item.href ||
                  (item.href !== '/dashboard' && pathname.startsWith(item.href));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-3 text-[0.9375rem] font-medium transition-colors',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-primary'
                        : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                    )}
                  >
                    <item.icon className="size-5" />
                    {item.label}
                  </Link>
                );
              })}
              {user.role === 'exhibitor' && (
                <>
                  <Separator className="my-2" />
                  <Link
                    href="/apply"
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-3 text-[0.9375rem] font-medium transition-colors',
                      pathname === '/apply'
                        ? 'bg-sidebar-accent text-sidebar-primary'
                        : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                    )}
                  >
                    <Sparkles className="size-5" />
                    Run Shows
                  </Link>
                </>
              )}
            </>
          )}
        </nav>

        {/* Sidebar footer */}
        <div className="border-t p-3">
          <Link
            href="/settings"
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-3 text-[0.9375rem] font-medium transition-colors',
              pathname === '/settings'
                ? 'bg-sidebar-accent text-sidebar-primary'
                : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
            )}
          >
            <Settings className="size-5" />
            Settings
          </Link>
          <button
            onClick={() => signOut({ callbackUrl: '/' })}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-[0.9375rem] font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
          >
            <LogOut className="size-5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar with breadcrumbs (desktop) */}
        <header className="hidden h-[4.5rem] items-center border-b px-6 md:flex">
          <nav className="flex items-center gap-1.5 text-[0.9375rem] text-muted-foreground">
            <Link href="/" className="hover:text-foreground">
              Home
            </Link>
            {breadcrumbs.map((crumb) => (
              <span key={crumb.href} className="flex items-center gap-1.5">
                <ChevronRight className="size-4" />
                {crumb.isLast ? (
                  <span className="font-medium text-foreground">
                    {crumb.label}
                  </span>
                ) : (
                  <Link href={crumb.href} className="hover:text-foreground">
                    {crumb.label}
                  </Link>
                )}
              </span>
            ))}
          </nav>
        </header>

        {/* Mobile header */}
        <header className="flex h-16 items-center justify-between border-b px-3 sm:px-4 md:hidden">
          <div className="flex items-center gap-2 min-w-0">
            {parentPath ? (
              <>
                <Link
                  href={parentPath}
                  aria-label="Go back"
                  className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <ChevronLeft className="size-5" />
                </Link>
                {mobileTitle && (
                  <span className="truncate text-[0.9375rem] font-medium">
                    {mobileTitle}
                  </span>
                )}
              </>
            ) : (
              <Link href="/" className="font-serif text-xl font-bold tracking-tight text-primary">
                Remi
              </Link>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {(user.role === 'secretary' || user.role === 'admin' || user.role === 'steward') && (
              <RoleSwitcherCompact activeView="exhibitor" showSteward={user.role === 'steward' || user.role === 'secretary' || user.role === 'admin'} preferRole={user.role} />
            )}
            <Button variant="ghost" size="sm" className="size-11" asChild>
              <Link href="/settings" aria-label="Settings">
                <Settings className="size-5" />
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-9 gap-1.5 px-2.5 text-xs text-muted-foreground"
              onClick={() => signOut({ callbackUrl: '/' })}
            >
              <LogOut className="size-4" />
              <span className="sr-only sm:not-sr-only">Sign Out</span>
            </Button>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto">
          {/* Full available width — matches secretary-shell; no centred cap
              on the work surfaces (Michael, 2026-08-03). */}
          <div className="px-2 py-4 pb-28 sm:px-4 sm:py-6 md:pb-8 lg:px-8">
            {children}
          </div>
        </main>

        {/* Mobile bottom tab bar */}
        <nav
          className={cn(
            'fixed bottom-0 left-0 right-0 z-50 flex border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden',
            // An admin has too many tabs for a phone: scroll sideways, no scrollbar.
            isAdmin && 'overflow-x-auto scrollbar-hide',
          )}
        >
          {(isAdmin ? adminMobileItems : personalNavItems.filter((item) => !('sidebarOnly' in item))).map((item) => {
            const isActive =
              item.href === '/admin'
                ? pathname === '/admin'
                : pathname === item.href ||
                  (item.href !== '/dashboard' && pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                ref={isActive ? activeTabRef : undefined}
                className={cn(
                  isAdmin
                    ? 'flex flex-none w-[4.25rem] flex-col items-center justify-center gap-0.5 min-h-[48px] py-2 text-xs font-medium whitespace-nowrap transition-colors'
                    : 'flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[48px] py-2 text-xs sm:text-xs font-medium transition-colors',
                  isActive
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <item.icon className="size-5" />
                <span className="truncate max-w-full">{item.mobileLabel}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
