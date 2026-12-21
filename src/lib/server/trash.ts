import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

/** A removed user can't sign in until restored or permanently deleted. */
const BAN_FOREVER = "876000h";

export async function setAuthUserBanned(userId: string, banned: boolean) {
  const { error } = await getSupabaseAdmin().auth.admin.updateUserById(userId, {
    ban_duration: banned ? BAN_FOREVER : "none",
  });
  return error;
}

/** An expense row plus the rows that are lost with it. */
export interface ExpenseBundle {
  expense: Record<string, any>;
  vouchers: Record<string, any>[];
  history: Record<string, any>[];
  comments: Record<string, any>[];
}

export interface UserSnapshot {
  profile: Record<string, any> | null;
  role: string;
  expenses: ExpenseBundle[];
}

type Err = { message: string } | null;

/** Read expenses with their vouchers, history and comments. */
export async function loadExpenseBundles(
  expenseIds: string[]
): Promise<{ bundles: ExpenseBundle[]; error: Err }> {
  if (!expenseIds.length) return { bundles: [], error: null };
  const supabase = getSupabaseAdmin();
  const [exp, vou, his, com] = await Promise.all([
    supabase.from("expense_new").select("*").in("id", expenseIds),
    supabase.from("vouchers").select("*").in("expense_id", expenseIds),
    supabase.from("expense_history").select("*").in("expense_id", expenseIds),
    supabase.from("expense_comments").select("*").in("expense_id", expenseIds),
  ]);
  const error = exp.error || vou.error || his.error || com.error;
  if (error) return { bundles: [], error };
  const group = (rows: any[] | null) => {
    const map = new Map<string, any[]>();
    for (const r of rows ?? []) map.set(r.expense_id, [...(map.get(r.expense_id) ?? []), r]);
    return map;
  };
  const v = group(vou.data), h = group(his.data), c = group(com.data);
  return {
    bundles: (exp.data ?? []).map((expense) => ({
      expense,
      vouchers: v.get(expense.id) ?? [],
      history: h.get(expense.id) ?? [],
      comments: c.get(expense.id) ?? [],
    })),
    error: null,
  };
}

/** Delete expenses and the rows that hang off them. */
export async function deleteExpenseRows(expenseIds: string[]): Promise<Err> {
  if (!expenseIds.length) return null;
  const supabase = getSupabaseAdmin();
  for (const table of ["vouchers", "expense_history", "expense_comments"]) {
    const { error } = await supabase.from(table).delete().in("expense_id", expenseIds);
    if (error) return error;
  }
  const { error } = await supabase.from("expense_new").delete().in("id", expenseIds);
  return error;
}

/** Put expenses back exactly as they were (same ids, numbers and timestamps). */
export async function restoreExpenseBundles(bundles: ExpenseBundle[]): Promise<Err> {
  if (!bundles.length) return null;
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("expense_new")
    .upsert(bundles.map((b) => b.expense), { onConflict: "id" });
  if (error) return error;
  const parts: [string, Record<string, any>[]][] = [
    ["vouchers", bundles.flatMap((b) => b.vouchers)],
    ["expense_history", bundles.flatMap((b) => b.history)],
    ["expense_comments", bundles.flatMap((b) => b.comments)],
  ];
  for (const [table, rows] of parts) {
    if (!rows.length) continue;
    const { error: e } = await supabase.from(table).upsert(rows, { onConflict: "id" });
    if (e) return e;
  }
  return null;
}

export function expenseTrashLabel(expense: Record<string, any>, creator?: string | null) {
  const amount = expense.amount != null ? `₹${expense.amount}` : "";
  return {
    title: String(expense.expense_type || "Expense"),
    subtitle: [amount, creator, expense.unique_id].filter(Boolean).join(" · ") || null,
  };
}

/** Snapshot an expense into Trash, then delete it. */
export async function trashExpense(expenseId: string, orgId: string, deletedBy: string): Promise<Err> {
  const supabase = getSupabaseAdmin();
  const { bundles, error } = await loadExpenseBundles([expenseId]);
  if (error) return error;
  const bundle = bundles[0];
  if (!bundle) return { message: "Expense not found" };

  const { data: creator } = await supabase
    .from("profiles")
    .select("full_name, email")
    .eq("user_id", bundle.expense.user_id)
    .maybeSingle();
  const label = expenseTrashLabel(bundle.expense, creator?.full_name || creator?.email);

  const { data: record, error: insertError } = await supabase
    .from("deleted_records")
    .insert({
      org_id: orgId,
      record_type: "expense",
      record_id: expenseId,
      ...label,
      snapshot: bundle,
      deleted_by: deletedBy,
    })
    .select("id")
    .single();
  if (insertError) return insertError;

  const deleteError = await deleteExpenseRows([expenseId]);
  if (deleteError) {
    await supabase.from("deleted_records").delete().eq("id", record.id);
    return deleteError;
  }
  return null;
}
