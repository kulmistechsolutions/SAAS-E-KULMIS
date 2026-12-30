"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronDown, LogOut, Menu, Search, User, X } from "lucide-react";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useAuth } from "@/lib/auth";
import { activeAcademicYear, ensureAcademicsLoaded, useAcademicsState } from "@/lib/academics/store";
import { toast } from "@/lib/toast";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { NotificationsBell } from "./notifications-bell";
import { DivisionSelect } from "@/components/academics/division-select";
import { useT } from "@/lib/i18n/provider";

interface TopbarProps {
  onMenuClick: () => void;
  userName: string;
  userRole: string;
}

export function Topbar({ onMenuClick, userName, userRole }: TopbarProps) {
  const tr = useT();
  const router = useRouter();
  const t = useT();
  const { logout, user } = useAuth();
  const academics = useAcademicsState();
  const isTeacher = user?.role === "TEACHER";
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  // On a phone the search box opens under the bar instead of living in it.
  const [searchOpen, setSearchOpen] = useState(false);
  const activeYear =
    academics.academicYears.find((y) => y.status === "ACTIVE")?.name ||
    activeAcademicYear() ||
    "—";

  useEffect(() => {
    void ensureAcademicsLoaded();
  }, []);

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && query.trim()) {
      setSearchOpen(false);
      router.push(`/students?q=${encodeURIComponent(query.trim())}`);
    }
  }

  function handleLogout() {
    setMenuOpen(false);
    logout();
    router.replace("/login");
  }

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur-md sm:gap-3 sm:px-6">
      {/* Mobile menu */}
      <button
        onClick={onMenuClick}
        aria-label={t("topbar.openMenu")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary lg:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Search */}
      <div className="relative hidden min-w-0 max-w-md flex-1 items-center sm:flex">
        <Search className="pointer-events-none absolute start-3 h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          placeholder={t("topbar.searchPlaceholder")}
          className="h-10 w-full rounded-lg border border-input bg-secondary/50 ps-9 pe-16 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:bg-background"
        />
        <kbd className="absolute end-3 hidden items-center gap-0.5 rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground md:inline-flex">
          {tr("layoutTopbar.ctrlK")}
        </kbd>
      </div>

      <div className="ms-auto flex items-center gap-2 sm:gap-3">
        {!isTeacher && <DivisionSelect className="max-w-[8.5rem] sm:max-w-[14rem]" />}

        {/* Academic year */}
        <button
          onClick={() => toast(`Active academic year: ${activeYear}`, "info")}
          className="hidden items-center gap-2 rounded-lg border border-input bg-background px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary md:inline-flex"
        >
          <span className="hidden text-muted-foreground xl:inline">
            {t("topbar.academicYear")}
          </span>
          <span className="whitespace-nowrap">{activeYear}</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        </button>

        <button
          type="button"
          onClick={() => setSearchOpen((o) => !o)}
          aria-label={t("common.search")}
          aria-expanded={searchOpen}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-input text-muted-foreground transition-colors hover:bg-secondary sm:hidden"
        >
          {searchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
        </button>

        <LanguageSwitcher />
        <div className="hidden sm:block">
          <ThemeToggle />
        </div>

        <NotificationsBell />

        {/* User */}
        <div className="relative">
          <button
            onClick={() => setMenuOpen((o) => !o)}
            className="flex items-center gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-secondary"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
              {userName.charAt(0).toUpperCase()}
            </span>
            <span className="hidden text-start leading-tight sm:block">
              <span className="block max-w-[7rem] truncate text-sm font-semibold text-foreground lg:max-w-[12rem]">
                {userName}
              </span>
              <span className="block max-w-[7rem] truncate text-[11px] text-muted-foreground lg:max-w-[12rem]">
                {userRole}
              </span>
            </span>
            <ChevronDown className="hidden h-4 w-4 text-muted-foreground sm:block" />
          </button>

          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute end-0 top-full z-50 mt-2 w-48 overflow-hidden rounded-lg border bg-card py-1 shadow-lg">
                <div className="border-b px-3 py-2">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {userName}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {userRole}
                  </p>
                </div>
                {/* What the narrow bar has no room for. */}
                <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm md:hidden">
                  <span className="min-w-0">
                    <span className="block text-[11px] text-muted-foreground">
                      {t("topbar.academicYear")}
                    </span>
                    <span className="font-medium">{activeYear}</span>
                  </span>
                  <span className="sm:hidden">
                    <ThemeToggle />
                  </span>
                </div>
                {isTeacher ? (
                  <Link
                    href="/profile"
                    onClick={() => setMenuOpen(false)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground transition-colors hover:bg-secondary"
                  >
                    <User className="h-4 w-4 text-muted-foreground" />
                    {t("nav.myProfile")}
                  </Link>
                ) : (
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      toast("Profile page — coming soon", "info");
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground transition-colors hover:bg-secondary"
                  >
                    <User className="h-4 w-4 text-muted-foreground" />
                    {t("nav.myProfile")}
                  </button>
                )}
                <button
                  onClick={handleLogout}
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm text-rose-600 transition-colors hover:bg-secondary dark:text-rose-400"
                >
                  <LogOut className="h-4 w-4" />
                  {t("topbar.logout")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {searchOpen && (
        <div className="absolute inset-x-0 top-full border-b bg-background p-3 shadow-sm sm:hidden">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute start-3 h-4 w-4 text-muted-foreground" />
            <input
              type="search"
              enterKeyHint="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder={t("topbar.searchPlaceholder")}
              className="h-11 w-full rounded-lg border border-input bg-card ps-9 pe-3 outline-none placeholder:text-muted-foreground focus:border-primary"
            />
          </div>
        </div>
      )}
    </header>
  );
}
