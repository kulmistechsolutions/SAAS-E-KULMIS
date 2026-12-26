"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, GraduationCap, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n/provider";
import { useSchoolBranding } from "@/lib/settings/use-school-branding";
import { apiVerifyStudent, type ApiVerifiedStudent } from "@/lib/examinations/api";

const STATUS_KEY = {
  ACTIVE: "verify.studying",
  GRADUATED: "verify.graduated",
  INACTIVE: "verify.inactive",
} as const;

/** Anyone holding a student's ID can check the school really issued it. */
export default function VerifyStudentPage() {
  const t = useT();
  const branding = useSchoolBranding();
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [student, setStudent] = useState<ApiVerifiedStudent | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (raw: string) => {
      const id = raw.trim();
      if (!id) return;
      setLoading(true);
      setStudent(null);
      setError(null);
      try {
        setStudent(await apiVerifyStudent(id));
      } catch (e) {
        const status = (e as { status?: number }).status;
        // "Not found" is the answer itself; anything else says why it failed.
        setError(
          status === 404 || status === 400 || !(e instanceof Error)
            ? t("verify.notFound")
            : e.message,
        );
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  // A link or QR code can carry the ID: /verify?code=STD0001
  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get("code");
    if (!given) return;
    setCode(given);
    void run(given);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = student
    ? [
        [t("verify.name"), student.fullName],
        [t("verify.id"), student.studentCode],
        [t("verify.status"), t(STATUS_KEY[student.status])],
        [t("verify.klass"), [student.className, student.section].filter(Boolean).join(" · ")],
        [t("verify.year"), student.academicYear],
      ]
    : [];

  return (
    <main className="min-h-screen bg-secondary/30 p-4 sm:p-8">
      <div className="mx-auto max-w-lg">
        <div className="mb-8 text-center">
          {branding.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={branding.logoUrl}
              alt={branding.name}
              className="mx-auto mb-4 h-14 w-14 rounded-2xl object-contain shadow-lg"
            />
          ) : (
            <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <GraduationCap className="h-7 w-7" />
            </span>
          )}
          <h1 className="text-2xl font-bold">{branding.name}</h1>
          <p className="mt-2 text-lg font-semibold">{t("verify.title")}</p>
        </div>

        <form
          className="rounded-2xl border bg-card p-6 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void run(code);
          }}
        >
          <label htmlFor="student-id" className="mb-2 block text-sm font-medium">
            {t("verify.enter")}
          </label>
          <div className="flex gap-2">
            <Input id="student-id" value={code} onChange={(e) => setCode(e.target.value)} />
            <Button type="submit" disabled={loading}>
              <Search className="me-2 h-4 w-4" />
              {loading ? t("verify.checking") : t("verify.button")}
            </Button>
          </div>
        </form>

        {error && (
          <p role="alert" className="mt-6 text-center text-rose-600">
            {error}
          </p>
        )}

        {student && (
          <div className="mt-6 rounded-2xl border bg-card p-6 shadow-sm">
            <p className="mb-4 flex items-center gap-2 font-semibold text-emerald-600">
              <BadgeCheck className="h-5 w-5" />
              {t("verify.valid")}
            </p>
            <dl className="divide-y">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-2 text-sm">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-end font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
    </main>
  );
}
