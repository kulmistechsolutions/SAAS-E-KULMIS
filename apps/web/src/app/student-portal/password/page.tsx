"use client";

import { KeyRound } from "lucide-react";
import { ChangePasswordForm } from "@/components/users/change-password-form";
import { apiStudentPortalChangePassword } from "@/lib/student-portal/api";
import { useT } from "@/lib/i18n/provider";

export default function StudentPasswordPage() {
  const t = useT();
  return (
    <div className="space-y-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold">
        <KeyRound className="h-6 w-6 text-primary" /> {t("auth.changePassword")}
      </h1>
      <div className="rounded-xl border bg-card p-5 shadow-sm sm:p-6">
        <ChangePasswordForm onSubmit={apiStudentPortalChangePassword} />
      </div>
    </div>
  );
}
