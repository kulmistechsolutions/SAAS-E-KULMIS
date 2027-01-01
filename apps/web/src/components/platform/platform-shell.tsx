"use client";


import { useT, type TranslationKey } from "@/lib/i18n/provider";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  HeartPulse,
  Server,
  Bell,
  Building2,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Settings2,
  Shield,
  Sparkles,
  MessagesSquare,
  Layers,
  ExternalLink,
  BarChart3,
  ScrollText,
  ShieldCheck,
  Menu,
  X,
  UsersRound,
  HandCoins,
} from "lucide-react";
import { usePlatformAuth } from "@/lib/platform/auth";
import { countUnread, fetchPlatformEvents, getLastSeenAt } from "@/lib/platform/notifications";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { cn } from "@/lib/utils";

/**
 * The platform's own navigation, in sections.
 *
 * SMS earned one: eight of its pages sat in a flat list of eleven, so finding
 * the one about school accounts meant reading every entry. The sections are
 * headings, not menus — nothing collapses, because a sidebar that hides where
 * you are is worse than a long one.
 */
type Nav = {
  section: string | null;
  items: {
    href: string;
    label?: string;
    labelKey?: TranslationKey;
    icon: typeof LayoutDashboard;
    exact?: boolean;
  }[];
}[];

const NAV: Nav = [
  {
    section: null,
    items: [
      { href: "/platform", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { href: "/platform/notifications", label: "Notifications", icon: Bell },
      { href: "/platform/prompts", label: "Messages & feedback", icon: MessagesSquare },
      { href: "/platform/schools", label: "Schools", icon: Building2 },
      { href: "/platform/school-activity", label: "School Activity", icon: Activity },
      { href: "/platform/system-health", label: "System Health", icon: Server },
      { href: "/platform/data-health", label: "Data Health", icon: HeartPulse },
      { href: "/platform/subscriptions", label: "Subscriptions", icon: Layers },
      { href: "/platform/agents", labelKey: "platformAgents.title", icon: UsersRound },
    ],
  },
  {
    section: "SMS Management",
    items: [
      { href: "/platform/sms", label: "Packages", icon: MessageSquare, exact: true },
      { href: "/platform/sms/schools", label: "School accounts", icon: ShieldCheck },
      { href: "/platform/sms/usage", label: "Usage", icon: BarChart3 },
      { href: "/platform/sms/delivery", label: "Delivery logs", icon: ScrollText },
      { href: "/platform/sms/payments", label: "Waafi payments", icon: CreditCard },
      { href: "/platform/sms/settings", label: "Provider settings", icon: Settings2 },
    ],
  },
  {
    section: "Platform",
    items: [
      { href: "/platform/ai", label: "AI Grading", icon: Sparkles },
      { href: "/platform/error-logs", label: "Error Logs", icon: AlertTriangle },
    ],
  },
];

/** An agent has one page; the API refuses them all the others. */
const AGENT_HOME = "/platform/agent";
const AGENT_NAV: Nav = [
  {
    section: null,
    items: [{ href: AGENT_HOME, labelKey: "platformAgents.myPage", icon: HandCoins, exact: true }],
  },
];

const UNREAD_POLL_MS = 60_000;

/**
 * The console's navigation, drawn once.
 *
 * It used to exist only as a rail hidden below `lg`, so on a phone the
 * platform console had no navigation at all — the whole of it was reachable
 * only by typing URLs. The same markup now serves the rail and the drawer.
 */
function PlatformNav({
  pathname,
  unread,
  isAgent,
  onNavigate,
  onLogout,
}: {
  pathname: string;
  unread: number;
  isAgent: boolean;
  onNavigate?: () => void;
  onLogout: () => void;
}) {
  const t = useT();
  return (
    <>
      <div className="border-b border-white/10 p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Shield className="h-5 w-5" />
          </span>
          <div>
            <p className="font-bold text-white">
              {t("platformPlatformShell.ekulmis")}
            </p>
            <p className="text-[11px] text-violet-300">
              {t(isAgent ? "platformAgents.agentConsole" : "platformPlatformShell.platformSuperAdmin")}
            </p>
          </div>
        </div>
      </div>
      <nav className="scrollbar-slim flex-1 space-y-1 overflow-y-auto p-3">
        {(isAgent ? AGENT_NAV : NAV).map((group) => (
          <div key={group.section ?? "top"} className={group.section ? "pt-4" : ""}>
            {group.section && (
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                {group.section}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-colors",
                      active
                        ? "bg-violet-600/90 font-medium text-white"
                        : "text-slate-400 hover:bg-white/5 hover:text-white",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.labelKey ? t(item.labelKey) : item.label}
                    {item.href === "/platform/notifications" && unread > 0 && (
                      <span className="ms-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-semibold text-white">
                        {unread > 99 ? "99+" : unread}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-white/10 p-3">
        <Link
          href="/login"
          onClick={onNavigate}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-white/5 hover:text-white"
        >
          <ExternalLink className="h-4 w-4" />
          {t("platformPlatformShell.schoolErpLogin")}
        </Link>
        <button
          type="button"
          onClick={onLogout}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
        >
          <LogOut className="h-4 w-4" />
          {t("platformPlatformShell.signOut")}
        </button>
      </div>
    </>
  );
}

export function PlatformShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const { admin, logout, isPreview } = usePlatformAuth();
  const isAgent = admin?.role === "AGENT";
  const [unread, setUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  async function refreshUnread() {
    try {
      const events = await fetchPlatformEvents();
      setUnread(countUnread(events, getLastSeenAt()));
    } catch {
      /* keep previous count */
    }
  }

  useEffect(() => {
    if (isAgent) return;
    void refreshUnread();
    const id = setInterval(() => void refreshUnread(), UNREAD_POLL_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAgent]);

  useEffect(() => {
    if (pathname === "/platform/notifications") setUnread(0);
  }, [pathname]);

  async function handleLogout() {
    await logout();
    router.replace("/platform/login");
  }

  return (
    // `dark` scopes the shared components to the dark palette. Button,
    // Dialog, Input and Select all paint with --background / --card, which
    // resolve light unless something above them says otherwise — which is why
    // every outline button in this console came out as a white pill on a dark
    // page, and why a dialog opened white.
    <div className="dark flex min-h-screen bg-[#0b1120] text-slate-200">
      <aside className="hidden w-60 shrink-0 flex-col border-e border-white/10 bg-[#0f172a] lg:flex">
        <PlatformNav
          pathname={pathname}
          unread={unread}
          isAgent={isAgent}
          onLogout={handleLogout}
        />
      </aside>

      {/* The same navigation as a drawer, because a console with no way to
          move around it on a phone is a console nobody can use on a phone. */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-black/60"
          />
          <div className="absolute inset-y-0 start-0 flex w-64 flex-col border-e border-white/10 bg-[#0f172a]">
            <PlatformNav
              pathname={pathname}
              unread={unread}
              isAgent={isAgent}
              onNavigate={() => setMenuOpen(false)}
              onLogout={handleLogout}
            />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-white/10 bg-[#0b1120]/90 px-4 py-3 backdrop-blur lg:px-6">
          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/5 hover:text-white"
            >
              {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <p className="text-sm font-bold text-white">
              {t(isAgent ? "platformAgents.agentConsole" : "platformPlatformShell.platformSuperAdmin")}
            </p>
          </div>
          {isAgent && <LanguageSwitcher className="ms-auto me-4" />}
          <div className={cn("text-end text-sm", !isAgent && "ms-auto")}>
            <p className="font-medium text-white">{admin?.name ?? admin?.username}</p>
            <p className="text-xs text-slate-400">
              {isPreview
                ? "Preview mode"
                : isAgent
                  ? t("platformAgents.agentRole")
                  : "Platform administrator"}
            </p>
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}

export function PlatformGuard({ children }: { children: React.ReactNode }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const { admin, loading, isPreview } = usePlatformAuth();
  // Keep each of them on their own side of the console. This only decides
  // what is drawn; what they may read is decided by the API.
  const isAgent = admin?.role === "AGENT";
  const astray = !!admin && isAgent !== (pathname === AGENT_HOME);

  useEffect(() => {
    if (!loading && !admin) router.replace("/platform/login");
    else if (astray) router.replace(isAgent ? AGENT_HOME : "/platform");
  }, [admin, loading, router, astray, isAgent]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b1120] text-slate-400">
        {t("platformPlatformShell.loadingPlatform")}
      </div>
    );
  }

  if (!admin || astray) return null;

  return (
    <>
      {isPreview ? (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-100">
          {t("platformPlatformShell.offlinePreviewApiTokenMissingLog")}
        </div>
      ) : null}
      <PlatformShell>{children}</PlatformShell>
    </>
  );
}
