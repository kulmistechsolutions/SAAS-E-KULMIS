"use client";


import { useT } from "@/lib/i18n/provider";
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Download,
  Eye,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Unlock,
  UserX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { AccountStatusBadge } from "@/components/users/status-badge";
import { UserFormDialog } from "@/components/users/user-form-dialog";
import { ResetPasswordDialog } from "@/components/users/reset-password-dialog";
import { ConfirmDialog } from "@/components/students/confirm-dialog";
import { BUILT_IN_ROLES, dateTime, roleLabel } from "@/lib/users/format";
import { isSchoolSuperAdminRole } from "@/lib/users/super-admin";
import { Badge } from "@/components/ui/badge";
import { printUserListReport } from "@/lib/users/print";
import {
  deleteUser,
  exportUsersCsv,
  getUser,
  listUsers,
  setAccountStatus,
  useUsersState,
} from "@/lib/users/store";
import type { AccountStatus } from "@/lib/users/types";
import { toast } from "@/lib/toast";
import { useHydrated } from "@/lib/use-hydrated";
import { useAuth } from "@/lib/auth";


export default function UsersListPage() {
  const t = useT();
  const mounted = useHydrated();
  const state = useUsersState();
  const { user: me } = useAuth();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState<AccountStatus | "">("");
  const [page, setPage] = useState(1);
  // How many rows at once. A list of thirteen pages is thirteen clicks
  // to read, and reading all of it is usually why it was opened.
  const [pageSize, setPageSize] = useState(15);
  const [showCreate, setShowCreate] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [resetId, setResetId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);


  const rows = useMemo(
    () =>
      mounted
        ? listUsers({
            search,
            role: role || undefined,
            status: status || undefined,
          })
        : [],
    [mounted, search, role, status, state],
  );

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const editUser = editId ? getUser(editId) ?? null : null;
  const resetUser = resetId ? getUser(resetId) : null;

  const roleOptions = [
    ...BUILT_IN_ROLES.map((r) => ({ id: r, label: roleLabel(r) })),
    ...state.roles.filter((r) => !r.builtIn).map((r) => ({ id: r.name, label: r.label })),
  ];

  if (!mounted) {
    return <div className="flex h-64 items-center justify-center text-muted-foreground">{t("usersList.loading")}</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">{t("usersList.allUsers")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("usersList.manageSystemAccountsRolesAndAccess")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-9"
            onClick={() => printUserListReport(rows, "User List Report")}
          >
            <Printer className="me-2 h-4 w-4" />
            {t("usersList.print")}
          </Button>
          <Button variant="outline" className="h-9" onClick={() => exportUsersCsv(rows)}>
            <Download className="me-2 h-4 w-4" />
            {t("usersList.exportCsv")}
          </Button>
          <Button className="h-9" onClick={() => setShowCreate(true)}>
            <Plus className="me-2 h-4 w-4" />
            {t("usersList.createUser")}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <Input
          placeholder={t("usersList.searchUserIdUsernameName")}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="h-9 max-w-xs"
        />
        <Select
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setPage(1);
          }}
          className="h-9 min-w-[180px]"
        >
          <option value="">{t("usersList.allRoles")}</option>
          {roleOptions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </Select>
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as AccountStatus | "");
            setPage(1);
          }}
          className="h-9 min-w-[140px]"
        >
          <option value="">{t("usersList.allStatuses")}</option>
          <option value="ACTIVE">{t("usersList.active")}</option>
          <option value="INACTIVE">{t("usersList.inactive")}</option>
          <option value="LOCKED">{t("usersList.locked")}</option>
        </Select>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="sticky top-0 bg-secondary text-start text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">#</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.userId")}</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.fullName")}</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.username")}</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.role")}</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.status")}</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.lastLogin")}</th>
                <th className="px-4 py-2.5 font-medium">{t("usersList.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => {
                // The school's owner account: never switched off, locked or
                // deleted, and changed only by the owner themselves.
                const owner = isSchoolSuperAdminRole(r.role);
                const mayChange = !owner || r.id === me?.userId;
                return (
                <tr key={r.id} className="border-t">
                  <td className="px-4 py-2.5 text-muted-foreground">{r.serial}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.userId}</td>
                  <td className="px-4 py-2.5 font-medium">{r.fullName}</td>
                  <td className="px-4 py-2.5">{r.username}</td>
                  <td className="px-4 py-2.5">
                    <span className="text-muted-foreground">{r.roleLabel}</span>
                    {isSchoolSuperAdminRole(r.role) && (
                      <Badge tone="warning" className="ms-2 text-[10px]">{t("usersList.protected")}</Badge>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <AccountStatusBadge status={r.status} />
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {r.lastLogin ? dateTime(r.lastLogin) : "—"}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex gap-1">
                      <Link
                        href={`/users/${r.id}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-secondary"
                      >
                        <Eye className="h-4 w-4" />
                      </Link>
                      {mayChange && (
                        <>
                          <Button variant="ghost" className="h-8 w-8 p-0" onClick={() => setEditId(r.id)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button variant="ghost" className="h-8 w-8 p-0" onClick={() => setResetId(r.id)}>
                            <KeyRound className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                      {owner || r.id === me?.userId ? null : r.status === "ACTIVE" ? (
                        <>
                          <Button
                            variant="ghost"
                            className="h-8 w-8 p-0"
                            onClick={async () => {
                              const res = await setAccountStatus(r.id, "INACTIVE");
                              toast(
                                res.ok ? "User deactivated" : res.error ?? "Failed",
                                res.ok ? "success" : "error",
                              );
                            }}
                          >
                            <UserX className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            className="h-8 w-8 p-0"
                            onClick={async () => {
                              const res = await setAccountStatus(r.id, "LOCKED");
                              toast(
                                res.ok ? "Account locked" : res.error ?? "Failed",
                                res.ok ? "success" : "error",
                              );
                            }}
                          >
                            <Lock className="h-4 w-4" />
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="ghost"
                          className="h-8 w-8 p-0 text-emerald-600"
                          onClick={async () => {
                            const res = await setAccountStatus(r.id, "ACTIVE");
                            toast(
                              res.ok ? "Account activated" : res.error ?? "Failed",
                              res.ok ? "success" : "error",
                            );
                          }}
                        >
                          <Unlock className="h-4 w-4" />
                        </Button>
                      )}
                      {!owner && r.id !== me?.userId && (
                        <Button
                          variant="ghost"
                          className="h-8 w-8 p-0 text-rose-600"
                          onClick={() => setDeleteId(r.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {rows.length > pageSize && (
          <div className="border-t px-4 py-3">
            <Pagination
              page={page}
              pageCount={pageCount}
              total={rows.length}
              pageSize={pageSize}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
              onPageChange={setPage}
            />
          </div>
        )}
      </div>

      <UserFormDialog open={showCreate} onClose={() => setShowCreate(false)} />
      <UserFormDialog
        open={!!editUser}
        user={editUser}
        onClose={() => setEditId(null)}
      />
      <ResetPasswordDialog
        open={!!resetId}
        userId={resetId}
        userName={resetUser?.fullName}
        onClose={() => setResetId(null)}
      />
      <ConfirmDialog
        open={!!deleteId}
        title={t("usersList.deleteUser")}
        message={t("usersList.thisActionRemovesTheUserAccount")}
        onConfirm={async () => {
          if (!deleteId) return;
          const res = await deleteUser(deleteId);
          if (!res.ok) toast(res.error ?? "Delete failed", "error");
          else toast("User deleted", "success");
          setDeleteId(null);
        }}
        onClose={() => setDeleteId(null)}
      />
    </div>
  );
}
