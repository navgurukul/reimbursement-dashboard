"use client";

import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { useOrgStore } from "@/store/useOrgStore";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ExpenseStatusBadge } from "@/components/ExpenseStatusBadge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface TrashRecord {
  id: string;
  type: "user" | "expense";
  title: string;
  subtitle: string | null;
  deletedAt: string;
  role: string | null;
  expenseCount: number;
  amount: number | null;
  status: string | null;
  expenseDate: string | null;
  createdBy: string | null;
  deletedBy: string | null;
}

type Pending = { action: "restore" | "purge"; item: TrashRecord };

const formatDate = (value: string) =>
  new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function ActionButtons({
  item,
  onPick,
}: {
  item: TrashRecord;
  onPick: (p: Pending) => void;
}) {
  return (
    <div className="flex justify-start gap-2">
      <Button size="sm" variant="outline" onClick={() => onPick({ action: "restore", item })}>
        <RotateCcw className="size-4" /> Restore
      </Button>
      <Button size="sm" variant="outline" onClick={() => onPick({ action: "purge", item })}>
        <Trash2 className="size-4 text-red-600" /> Delete
      </Button>
    </div>
  );
}

export default function TrashPage() {
  const org = useOrgStore((s) => s.organization);
  const userRole = useOrgStore((s) => s.userRole);
  const [records, setRecords] = useState<TrashRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<Pending | null>(null);
  const [restoreExpenses, setRestoreExpenses] = useState(true);
  const [busy, setBusy] = useState(false);

  const [tab, setTab] = useState<"user" | "expense">("user");
  const [counts, setCounts] = useState({ user: 0, expense: 0 });

  // Loads the records of the open tab (plus both counts).
  const load = useCallback(async () => {
    if (!org?.id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/trash?orgId=${org.id}&type=${tab}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not load Trash");
      setRecords(body.records);
      setCounts(body.counts);
    } catch (e: any) {
      toast.error("Could not load Trash", { description: e.message });
    } finally {
      setLoading(false);
    }
  }, [org?.id, tab]);

  useEffect(() => {
    if (userRole === "owner") void load();
    else if (userRole) setLoading(false);
  }, [userRole, load]);

  const openDialog = (next: Pending) => {
    setRestoreExpenses(true);
    setPending(next);
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const res =
        pending.item.type === "user"
          ? await fetch("/api/trash/users", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: pending.action,
                recordId: pending.item.id,
                restoreExpenses,
              }),
            })
          : await fetch("/api/trash/expenses", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: pending.action, recordId: pending.item.id }),
            });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Something went wrong");
      toast.success(
        pending.action === "restore" ? "Restored" : "Deleted permanently"
      );
      setPending(null);
      await load();
    } catch (e: any) {
      toast.error("Action failed", { description: e.message });
    } finally {
      setBusy(false);
      void load(); // also picks up partial restores
    }
  };

  if (userRole && userRole !== "owner") {
    return (
      <div className="space-y-6">
        <PageHeader title="Trash Details" />
        <EmptyState title="Only owners can open Trash" />
      </div>
    );
  }

  const users = records.filter((r) => r.type === "user");
  const expenses = records.filter((r) => r.type === "expense");
  const isUser = pending?.item.type === "user";
  const purge = pending?.action === "purge";
  const userExpenseCount = pending?.item.expenseCount ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trash Details"
        description="Deleted users and expenses. Restore them, or delete them permanently."
      />

      {(
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setRecords([]);
            setLoading(true);
            setTab(v as "user" | "expense");
          }}
        >
          <TabsList>
            <TabsTrigger value="user">Users ({counts.user})</TabsTrigger>
            <TabsTrigger value="expense">Expenses ({counts.expense})</TabsTrigger>
          </TabsList>

          <TabsContent value="user">
            <Card className="py-0">
              <CardContent className="p-0">
                <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Role</TableHead>
                        <TableHead>Expenses</TableHead>
                        <TableHead>Deleted</TableHead>
                        <TableHead>Deleted by</TableHead>
                        <TableHead className="text-left">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {loading && (
                        <TableRow>
                          <TableCell colSpan={7} className="h-24 text-center">
                            <Spinner className="mx-auto size-5" />
                          </TableCell>
                        </TableRow>
                      )}
                      {!loading && users.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                            No deleted users.
                          </TableCell>
                        </TableRow>
                      )}
                      {!loading && users.map((u) => (
                        <TableRow key={u.id}>
                          <TableCell className="font-medium">{u.title}</TableCell>
                          <TableCell>{u.subtitle || "—"}</TableCell>
                          <TableCell className="capitalize">{u.role || "member"}</TableCell>
                          <TableCell>{u.expenseCount}</TableCell>
                          <TableCell>{formatDate(u.deletedAt)}</TableCell>
                          <TableCell>{u.deletedBy || "—"}</TableCell>
                          <TableCell className="text-right">
                            <ActionButtons item={u} onPick={openDialog} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="expense">
            <Card className="py-0">
              <CardContent className="p-0">
                <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Deleted</TableHead>
                        <TableHead>Expense type</TableHead>
                        <TableHead>Amount</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Created by</TableHead>
                        <TableHead>Deleted by</TableHead>
                        <TableHead className="text-left">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {loading && (
                        <TableRow>
                          <TableCell colSpan={8} className="h-24 text-center">
                            <Spinner className="mx-auto size-5" />
                          </TableCell>
                        </TableRow>
                      )}
                      {!loading && expenses.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                            No deleted expenses.
                          </TableCell>
                        </TableRow>
                      )}
                      {!loading && expenses.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell>{formatDate(e.deletedAt)}</TableCell>
                          <TableCell>{e.title}</TableCell>
                          <TableCell>{e.amount != null ? `₹${e.amount}` : "—"}</TableCell>
                          <TableCell>
                            {e.expenseDate
                              ? new Date(e.expenseDate).toLocaleDateString("en-IN", { dateStyle: "medium" })
                              : "—"}
                          </TableCell>
                          <TableCell>{e.status ? <ExpenseStatusBadge status={e.status} /> : "—"}</TableCell>
                          <TableCell>{e.createdBy || "—"}</TableCell>
                          <TableCell>{e.deletedBy || "—"}</TableCell>
                          <TableCell className="text-left">
                            <ActionButtons item={e} onPick={openDialog} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      <Dialog open={!!pending} onOpenChange={(open) => !open && !busy && setPending(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {purge ? "Delete permanently?" : isUser ? "Restore user?" : "Restore expense?"}
            </DialogTitle>
            <DialogDescription>
              {purge
                ? isUser
                  ? "This permanently deletes the user and their expenses. It can't be undone."
                  : "This permanently deletes the expense, its voucher, history and comments. It can't be undone."
                : isUser
                  ? "They get their old role back and can sign in again."
                  : "The expense appears in the Expenses list again."}
            </DialogDescription>
          </DialogHeader>
          {isUser && !purge && userExpenseCount > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={restoreExpenses}
                onChange={(e) => setRestoreExpenses(e.target.checked)}
              />
              Also restore their {userExpenseCount} deleted expense
              {userExpenseCount === 1 ? "" : "s"}
            </label>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button variant={purge ? "destructive" : "default"} disabled={busy} onClick={confirm}>
              {busy && <Spinner className="size-4" />}
              {purge ? "Delete" : "Restore"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
