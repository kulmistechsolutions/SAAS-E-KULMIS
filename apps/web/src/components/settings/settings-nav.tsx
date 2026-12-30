"use client";

import { useT, type TranslationKey } from "@/lib/i18n/provider";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Printer,
  Bell,
  BookOpen,
  GraduationCap,
  Palette,
  Receipt,
  School,
  Shield,
  Split,
  Users,
  Wallet,
  ClipboardList,
  CalendarCheck,
  FileUp,
  History,
  Info,
  Layers,
  MapPin,
  Settings,
  TriangleAlert,
  ArrowLeftRight,
} from "lucide-react";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

const NAV: {
  href: string;
  label: TranslationKey;
  icon: LucideIcon;
  exact?: boolean;
}[] = [
  { href: "/settings", label: "settingsSettingsNav.dashboard", icon: Settings, exact: true },
  { href: "/settings/school", label: "settingsSettingsNav.schoolInformation", icon: School },
  { href: "/settings/branding", label: "settingsSettingsNav.branding", icon: Palette },
  { href: "/settings/academic", label: "settingsSettingsNav.academic", icon: BookOpen },
  {
    href: "/settings/academic-structure",
    label: "settingsSettingsNav.academicStructure",
    icon: Layers,
  },
  { href: "/settings/divisions", label: "settingsSettingsNav.divisions", icon: Split },
  { href: "/settings/villages", label: "settingsSettingsNav.villagesDistricts", icon: MapPin },
  { href: "/settings/students", label: "settingsSettingsNav.students", icon: GraduationCap },
  { href: "/settings/teachers", label: "settingsSettingsNav.teachers", icon: Users },
  { href: "/settings/parents", label: "settingsSettingsNav.parents", icon: Users },
  {
    href: "/settings/examinations",
    label: "settingsSettingsNav.examinations",
    icon: ClipboardList,
  },
  { href: "/settings/fees", label: "settingsSettingsNav.fees", icon: Wallet },
  {
    href: "/settings/documents",
    label: "settingsSettingsNav.documents",
    icon: Printer,
  },
  { href: "/settings/salary", label: "settingsSettingsNav.salary", icon: Receipt },
  { href: "/settings/expenses", label: "settingsSettingsNav.expenses", icon: Receipt },
  { href: "/settings/attendance", label: "settingsSettingsNav.attendance", icon: CalendarCheck },
  { href: "/settings/library", label: "settingsSettingsNav.library", icon: BookOpen },
  { href: "/settings/quiz", label: "settingsSettingsNav.onlineQuiz", icon: ClipboardList },
  { href: "/settings/notifications", label: "settingsSettingsNav.notifications", icon: Bell },
  { href: "/settings/security", label: "settingsSettingsNav.security", icon: Shield },
  { href: "/settings/system", label: "settingsSettingsNav.settingsActivity", icon: History },
  { href: "/settings/import-export", label: "settingsSettingsNav.importExport", icon: FileUp },
  { href: "/settings/subscription", label: "settingsSettingsNav.subscription", icon: Layers },
  {
    href: "/settings/transfer-academic-year",
    label: "settingsSettingsNav.transferAcademicYear",
    icon: ArrowLeftRight,
  },
  { href: "/settings/danger-zone", label: "settingsSettingsNav.dangerZone", icon: TriangleAlert },
];

export function SettingsNav() {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  // "/settings/academic" is also the start of "/settings/academic-structure".
  const isActive = (item: (typeof NAV)[number]) =>
    pathname === item.href || (!item.exact && pathname.startsWith(`${item.href}/`));

  return (
    <>
    {/* Twenty-five links stacked above every page is a screen and a half of
        scrolling on a phone, so there the same list is one box. */}
    <div className="lg:hidden">
      <Select
        aria-label={t("settingsLayout.configuration")}
        value={NAV.find(isActive)?.href ?? "/settings"}
        onChange={(e) => router.push(e.target.value)}
      >
        {NAV.map((item) => (
          <option key={item.href} value={item.href}>
            {t(item.label)}
          </option>
        ))}
      </Select>
    </div>
    <nav className="hidden space-y-0.5 lg:block">
      {NAV.map((item) => {
        const active = isActive(item);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors",
              active
                ? "bg-primary/10 font-medium text-primary"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <item.icon className="h-4 w-4 shrink-0" />
            {t(item.label)}
          </Link>
        );
      })}
    </nav>
    </>
  );
}
