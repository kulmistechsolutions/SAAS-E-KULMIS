"use client";


import { useT } from "@/lib/i18n/provider";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarClock,
  ClipboardList,
  Download,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Receipt,
  ScrollText,
  User,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useSchoolBranding } from "@/lib/settings/use-school-branding";
import { ChildSelector } from "@/components/parents/child-selector";
import {
  logoutParent,
  unreadNotificationCount,
} from "@/lib/parent-portal/store";
import { usePortal } from "./portal-context";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const NAV = [
  {
    href: "/parent-portal",
    label: "Dashboard",
    icon: LayoutDashboard,
    exact: true,
  },
  { href: "/parent-portal/profile", label: "My Profile", icon: User },
  { href: "/parent-portal/children", label: "My Children", icon: Users },
  {
    href: "/parent-portal/timetable",
    label: "Class Timetable",
    icon: CalendarClock,
  },
  {
    href: "/parent-portal/attendance",
    label: "Attendance",
    icon: CalendarCheck,
  },
  { href: "/parent-portal/cases", label: "Student Cases", icon: AlertTriangle },
  { href: "/parent-portal/exams", label: "Exam Results", icon: BookOpen },
  {
    href: "/parent-portal/quizzes",
    label: "Online Quizzes",
    icon: ClipboardList,
  },
  { href: "/parent-portal/fees", label: "Fee Information", icon: Wallet },
  { href: "/parent-portal/payments", label: "Payment History", icon: Receipt },
  { href: "/parent-portal/invoices", label: "Invoices", icon: ScrollText },
  {
    href: "/parent-portal/history",
    label: "Academic History",
    icon: GraduationCap,
  },
  {
    href: "/parent-portal/announcements",
    label: "Announcements",
    icon: Megaphone,
  },
  { href: "/parent-portal/notifications", label: "Notifications", icon: Bell },
  {
    href: "/parent-portal/downloads",
    label: "Download Center",
    icon: Download,
  },
];

export function PortalShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const {
    parent,
    children: childList,
    selectedChild,
    selectedChildId,
    setChild,
  } = usePortal();
  const branding = useSchoolBranding();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);
  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  const unread = unreadNotificationCount(parent.id);

  function handleLogout() {
    logoutParent();
    router.push("/parent-portal/login");
  }

  return (
    <div className="flex min-h-screen bg-secondary/30">
      <aside className="hidden w-60 shrink-0 flex-col border-e bg-card lg:flex">
        <div className="border-b p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-primary text-sm font-bold text-primary-foreground">
              {branding.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={branding.logoUrl}
                  alt=""
                  className="h-full w-full object-contain"
                />
              ) : (
                branding.name.slice(0, 2).toUpperCase()
              )}
            </div>
            <div>
              <p className="text-sm font-bold text-primary">{branding.name}</p>
              <p className="text-[11px] text-muted-foreground">{t("parentPortalPortalShell.parentPortal")}</p>
            </div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {NAV.map((item) => {
            const active = item.exact
              ? pathname === item.href
              : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
                  active
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                <item.icon className="h-4 w-4 shrink-0" />
                <span className="flex-1">{item.label}</span>
                {item.href.includes("notifications") && unread > 0 && (
                  <Badge className="h-5 min-w-5 justify-center px-1 text-[10px]">
                    {unread}
                  </Badge>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="border-t p-3">
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <LogOut className="h-4 w-4" />
            {t("parentPortalPortalShell.signOut")}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-6">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label={t("parentPortalPortalShell.openMenu")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-muted-foreground hover:bg-secondary lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">{t("parentPortalPortalShell.welcomeBack")}</p>
              <p className="truncate font-semibold">{parent.name}</p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <LanguageSwitcher />
              {unread > 0 && (
                <Link
                  href="/parent-portal/notifications"
                  className="relative rounded-lg border p-2 hover:bg-secondary"
                >
                  <Bell className="h-4 w-4" />
                  <span className="absolute -end-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] text-white">
                    {unread}
                  </span>
                </Link>
              )}
              {/* The child is named in the picker below; a long name here pushed
                  the page wider than a phone. */}
              <div className="hidden max-w-[14rem] text-end text-xs text-muted-foreground sm:block">
                <p>{parent.code}</p>
                <p className="truncate">{selectedChild?.fullName ?? "Select a child"}</p>
              </div>
            </div>
          </div>
          {childList.length > 1 && selectedChildId && (
            <div className="border-t px-4 py-2 lg:px-6">
              <ChildSelector
                students={childList}
                selectedId={selectedChildId}
                onChange={setChild}
              />
            </div>
          )}
        </header>

        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>

      {/* Mobile drawer — the full nav. */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setMenuOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col bg-card shadow-xl">
            <div className="flex items-center justify-between border-b p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-primary text-sm font-bold text-primary-foreground">
                  {branding.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={branding.logoUrl}
                      alt=""
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <BookOpen className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <p className="line-clamp-2 text-sm font-bold text-primary">
                    {branding.name}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {t("parentPortalPortalShell.parentPortal")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label={t("parentPortalPortalShell.closeMenu")}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-colors",
                      active
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <div className="border-t p-3">
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <LogOut className="h-4 w-4" />
                {t("parentPortalPortalShell.signOut")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
