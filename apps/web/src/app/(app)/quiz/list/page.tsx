"use client";


import { DivisionSelect } from "@/components/academics/division-select";
import { useOnDivisionChange } from "@/lib/academics/use-division";
import { useT } from "@/lib/i18n/provider";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Eye, FlaskConical, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { QuizStatusBadge } from "@/components/quiz/status-badge";
import { QUIZ_STATUSES } from "@/lib/quiz/format";
import { deleteQuiz, listQuizzes, useQuizState } from "@/lib/quiz/store";
import type { QuizStatus } from "@/lib/quiz/types";
import { toast } from "@/lib/toast";
import { useHydrated } from "@/lib/use-hydrated";
import { ExportMenu } from "@/components/export/export-menu";


export default function QuizListPage() {
  const t = useT();
  const mounted = useHydrated();
  const state = useQuizState();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<QuizStatus | "">("");
  const [page, setPage] = useState(1);
  // How many rows at once. A list of thirteen pages is thirteen clicks
  // to read, and reading all of it is usually why it was opened.
  const [pageSize, setPageSize] = useState(15);


  useOnDivisionChange(() => setPage(1));

  const rows = useMemo(
    () => (mounted ? listQuizzes({ search, status: status || undefined }) : []),
    [mounted, search, status, state],
  );
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);

  if (!mounted) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("quizList.allQuizzes")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("quizList.manageQuizzesAcrossTheSchool")}</p>
        </div>
        <div className="flex items-start gap-2">
          <ExportMenu
            className="[&>button]:h-9"
            disabled={rows.length === 0}
            spec={() => ({
              title: "Quizzes",
              fileName: "quizzes",
              subtitle: [`Status: ${status || "All"} · ${rows.length} quiz(zes)`],
              columns: [
                { key: "code", label: "Code" },
                { key: "title", label: "Title" },
                { key: "teacher", label: "Teacher" },
                { key: "classSection", label: "Class / Section" },
                { key: "subject", label: "Subject" },
                { key: "status", label: "Status" },
              ],
              rows: rows.map((r) => ({
                code: r.code,
                title: r.title,
                teacher: r.teacherName,
                classSection: `${r.className} — ${r.section}`,
                subject: r.subject,
                status: r.status,
              })),
            })}
          />
          <Link href="/quiz/create"><Button className="h-9"><Plus className="me-2 h-4 w-4" />{t("quizList.create")}</Button></Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <Input placeholder={t("quizList.searchQuizTeacherSubject")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="h-9 max-w-xs" />
        <DivisionSelect className="h-9 min-w-[140px]" />
        <Select value={status} onChange={(e) => { setStatus(e.target.value as QuizStatus | ""); setPage(1); }} className="h-9 min-w-[140px]">
          <option value="">{t("quizList.allStatuses")}</option>
          {QUIZ_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="sticky top-0 bg-secondary text-start text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">{t("quizList.code")}</th>
                <th className="px-4 py-2.5">{t("quizList.title")}</th>
                <th className="px-4 py-2.5">{t("quizList.teacher")}</th>
                <th className="px-4 py-2.5">{t("quizList.class")}</th>
                <th className="px-4 py-2.5">{t("quizList.subject")}</th>
                <th className="px-4 py-2.5">{t("quizList.status")}</th>
                <th className="px-4 py-2.5">{t("quizList.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="px-4 py-2.5 font-mono text-xs">{r.code}</td>
                  <td className="px-4 py-2.5 font-medium">{r.title}</td>
                  <td className="px-4 py-2.5">{r.teacherName}</td>
                  <td className="px-4 py-2.5">{r.className} — {r.section}</td>
                  <td className="px-4 py-2.5">{r.subject}</td>
                  <td className="px-4 py-2.5"><QuizStatusBadge status={r.status} /></td>
                  <td className="px-4 py-2.5">
                    <div className="flex gap-1">
                      <Link href={`/quiz/${r.id}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-secondary"><Eye className="h-4 w-4" /></Link>
                      <Link href={`/quiz/${r.id}/practice`} title={t("quizPractice.tryQuiz")} aria-label={t("quizPractice.tryQuiz")} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950/40"><FlaskConical className="h-4 w-4" /></Link>
                      <Button variant="ghost" className="h-8 w-8 p-0 text-rose-600" onClick={() => { deleteQuiz(r.id); toast("Quiz deleted", "success"); }}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length > pageSize && (
          <div className="border-t px-4 py-3">
            <Pagination page={page} pageCount={Math.ceil(rows.length / pageSize)} total={rows.length} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} onPageChange={setPage} />
          </div>
        )}
      </div>
    </div>
  );
}
