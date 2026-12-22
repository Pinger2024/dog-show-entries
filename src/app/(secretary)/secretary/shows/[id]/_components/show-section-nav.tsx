'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  FileText,
  FolderOpen,
  Handshake,
  Image as ImageIcon,
  LayoutDashboard,
  ListChecks,
  PawPrint,
  PoundSterling,
  Printer,
  Settings,
  Shield,
  Ticket,
  Trophy,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { trpc } from '@/lib/trpc';
import { GROUPS_SECTION } from '../_lib/groups-section';
import { useProgenyGroupsToConfirm } from './progeny-ready-reminder';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

const SECTION_BADGE_TONES: Record<'fresh' | 'honey', string> = {
  fresh: 'bg-se-fresh-soft text-se-fresh-deep',
  honey: 'bg-se-honey-soft text-se-honey-deep',
};

type Section = {
  path: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
};

const BASE_SECTIONS: Section[] = [
  { path: '', label: 'Secretary Tools', icon: LayoutDashboard, exact: true },
  { path: '/checklist', label: 'Show Checklist', icon: ListChecks },
  { path: '/schedule', label: 'Schedule', icon: CalendarDays },
  { path: '/entries', label: 'Entries', icon: Ticket },
  { path: '/financial', label: 'Financial', icon: PoundSterling },
  { path: '/catalogue', label: 'Catalogue', icon: BookOpen },
  { path: '/catalogue-settings', label: 'Catalogue Settings', icon: Settings },
  { path: '/results', label: 'Results', icon: Trophy },
  { path: '/reports', label: 'Reports', icon: FileText },
  { path: '/people', label: 'People', icon: Users },
  { path: '/sponsors', label: 'Sponsors', icon: Handshake },
  { path: '/adverts', label: 'Adverts', icon: ImageIcon },
  { path: '/documents', label: 'Documents & Reports', icon: FolderOpen },
  { path: '/print-shop', label: 'Print Shop', icon: Printer },
];

/** Regional (WUSV) shows only. */
const WUSV_SECTIONS: Section[] = [
  { ...GROUPS_SECTION, icon: PawPrint },
  { path: '/wusv-classes', label: 'SV Classes', icon: Shield },
];

function isActive(section: Section, pathname: string, basePath: string): boolean {
  if (section.exact) {
    return pathname === basePath || pathname === `${basePath}/`;
  }
  return pathname.startsWith(`${basePath}${section.path}`);
}

export function ShowSectionNav({ showId, isWusv = false }: { showId: string; isWusv?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const basePath = `/secretary/shows/${showId}`;

  const sections: Section[] = isWusv
    ? [...BASE_SECTIONS, ...WUSV_SECTIONS]
    : BASE_SECTIONS;

  const sectionMap = new Map(sections.map((s) => [s.path, s]));

  const sectionGroups = [
    {
      label: 'Manage',
      items: [
        '',
        '/checklist',
        '/schedule',
        '/entries',
        ...(isWusv ? [GROUPS_SECTION.path] : []),
        '/results',
        ...(isWusv ? ['/wusv-classes'] : []),
      ],
    },
    {
      label: 'Finance & Print',
      items: ['/financial', '/catalogue', '/catalogue-settings', '/reports', '/documents', '/print-shop'],
    },
    {
      label: 'Setup',
      items: ['/people', '/sponsors', '/adverts'],
    },
  ];
  const [open, setOpen] = useState(false);

  // Check for pending actions (accepted judges needing confirmation)
  const { data: judgeSummary } = trpc.secretary.getChecklistJudgeSummary.useQuery(
    { showId },
    { staleTime: 30_000 }
  );

  // Phase context for section badges
  const { data: phaseContext } = trpc.secretary.getShowPhaseContext.useQuery(
    { showId },
    { staleTime: 60_000 }
  );

  const pendingActions = (judgeSummary?.summary.accepted ?? 0) + (judgeSummary?.summary.declined ?? 0);
  const groupsToConfirm = useProgenyGroupsToConfirm(showId);

  // The number on a section: how many things are waiting for her there.
  const waitingCounts: Record<string, number> = {
    '/checklist': pendingActions,
    [GROUPS_SECTION.path]: groupsToConfirm,
  };

  // Phase-aware badges for sections
  function getSectionBadge(path: string): { label: string; tone: 'fresh' | 'honey' } | null {
    if (!phaseContext) return null;
    const { phase } = phaseContext;

    if (path === '/entries' && phase === 'entries_open') {
      return { label: 'Live', tone: 'fresh' };
    }
    if (path === '/results' && phase === 'show_day') {
      return { label: 'Recording', tone: 'fresh' };
    }
    if (path === '/results' && phase === 'post_show' && !phaseContext.resultsPublished) {
      return { label: 'Publish', tone: 'honey' };
    }
    return null;
  }

  // Find the currently active section
  const currentSection = sections.find((s) => isActive(s, pathname, basePath)) ?? sections[0];
  const CurrentIcon = currentSection.icon;
  // On a phone the menu is closed, so its button carries the total waiting
  // in the OTHER sections.
  const waitingElsewhere = Object.entries(waitingCounts).reduce(
    (sum, [path, n]) => (path === currentSection.path ? sum : sum + n),
    0,
  );

  return (
    <>
      {/* ─── Mobile: section picker button + bottom sheet ─── */}
      <div className="mb-4 lg:hidden">
        <button
          onClick={() => setOpen(true)}
          className="flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left transition-colors active:bg-muted"
        >
          <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <CurrentIcon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{currentSection.label}</p>
            <p className="text-xs text-muted-foreground">Tap to switch section</p>
          </div>
          <ChevronDown className="size-4 text-muted-foreground" />
          {waitingElsewhere > 0 && (
            <span className="flex size-5 items-center justify-center rounded-full bg-se-honey text-xs font-bold text-white">
              {waitingElsewhere > 9 ? '9+' : waitingElsewhere}
            </span>
          )}
        </button>

        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" showCloseButton={false} className="rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
            <SheetHeader className="pb-2">
              <SheetTitle className="text-base">Show Sections</SheetTitle>
            </SheetHeader>
            <div className="max-h-[60vh] space-y-4 overflow-y-auto px-4 pb-4">
              {sectionGroups.map((group) => (
                <div key={group.label}>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {group.items.map((path) => {
                      const section = sectionMap.get(path);
                      if (!section) return null;
                      const Icon = section.icon;
                      const active = isActive(section, pathname, basePath);
                      const waiting = waitingCounts[path] ?? 0;
                      const showBadge = waiting > 0 && !active;

                      return (
                        <button
                          key={path}
                          onClick={() => {
                            setOpen(false);
                            router.push(`${basePath}${path}`);
                          }}
                          className={cn(
                            'relative flex items-center gap-2.5 rounded-xl border px-3 py-3 text-left text-sm font-medium transition-colors min-h-[2.75rem]',
                            active
                              ? 'border-primary/30 bg-primary/10 text-primary'
                              : 'border-transparent bg-muted/50 text-foreground active:bg-muted'
                          )}
                        >
                          <Icon className="size-4 shrink-0" />
                          <span className="min-w-0 leading-tight">{section.label}</span>
                          {(() => {
                            const phaseBadge = getSectionBadge(path);
                            if (phaseBadge && !active) {
                              return (
                                <span className={cn("ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold", SECTION_BADGE_TONES[phaseBadge.tone])}>
                                  {phaseBadge.label}
                                </span>
                              );
                            }
                            return null;
                          })()}
                          {showBadge && (
                            <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-se-honey text-xs font-bold text-white">
                              {waiting > 9 ? '9+' : waiting}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </SheetContent>
        </Sheet>
      </div>

      {/* ─── Desktop: vertical sidebar nav ─── */}
      <nav className="hidden w-48 shrink-0 lg:sticky lg:top-6 lg:block lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto">
        <div className="sticky top-24 space-y-4">
          {sectionGroups.map((group) => (
            <div key={group.label}>
              <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((path) => {
                  const section = sectionMap.get(path);
                  if (!section) return null;
                  const href = `${basePath}${path}`;
                  const active = isActive(section, pathname, basePath);
                  const Icon = section.icon;
                  const waiting = waitingCounts[path] ?? 0;
                  const showBadge = waiting > 0 && !active;

                  return (
                    <Link
                      key={path}
                      href={href}
                      className={cn(
                        'relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                        active
                          ? 'bg-primary/10 text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                      <span className="min-w-0 leading-tight">{section.label}</span>
                      {(() => {
                        const phaseBadge = getSectionBadge(path);
                        if (phaseBadge && !active) {
                          return (
                            <span className={cn("ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold", SECTION_BADGE_TONES[phaseBadge.tone])}>
                              {phaseBadge.label}
                            </span>
                          );
                        }
                        return null;
                      })()}
                      {showBadge && (
                        <span className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-se-honey text-xs font-bold text-white">
                          {waiting > 9 ? '9+' : waiting}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </nav>
    </>
  );
}
