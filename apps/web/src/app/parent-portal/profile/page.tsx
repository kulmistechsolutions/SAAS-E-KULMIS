"use client";


import { useT } from "@/lib/i18n/provider";
import { KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { usePortal, usePortalAudit } from "@/components/parent-portal/portal-context";
import { ChangePasswordForm } from "@/components/users/change-password-form";
import { apiChangePassword } from "@/lib/teachers/api";
import { longDate, statusLabel } from "@/lib/students/format";

export default function ParentProfilePage() {
  const t = useT();
  const { parent } = usePortal();
  usePortalAudit("PROFILE_VIEWED");

  const fields = [
    ["Parent ID", parent.code],
    ["Full Name", parent.name],
    ["Phone", parent.phone],
    ["Alternative Phone", parent.altPhone ?? "—"],
    ["Email", parent.email ?? "—"],
    ["Address", parent.address ?? "—"],
    ["Occupation", parent.occupation ?? "—"],
    ["Registration Date", longDate(parent.registrationDate)],
    ["Account Status", statusLabel(parent.status)],
  ] as const;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("parentPortalProfile.myProfile")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("parentPortalProfile.viewYourAccountDetailsAndChange")}</p>
      </div>

      <div className="rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">{t("parentPortalProfile.accountInformation")}</h2>
          <Badge tone={parent.status === "ACTIVE" ? "success" : "muted"}>
            {statusLabel(parent.status)}
          </Badge>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          {fields.map(([label, value]) => (
            <div key={label} className="rounded-lg border bg-secondary/30 px-4 py-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 break-words font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" />
          <h2 className="font-semibold">{t("parentPortalProfile.changePassword")}</h2>
        </div>
        <ChangePasswordForm
          onSubmit={(currentPassword, newPassword) =>
            apiChangePassword({ currentPassword, newPassword })
          }
        />
      </div>
    </div>
  );
}
