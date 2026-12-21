import { NextRequest, NextResponse } from "next/server";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { forbidden, getOrgRole, getSignedInUser, unauthorized } from "@/lib/server/auth";
import { restoreExpenseBundles, trashExpense, type ExpenseBundle } from "@/lib/server/trash";

/**
 * Expense trash actions.
 *   delete  { expenseId }  - move to Trash (owner or admin)
 *   restore { recordId }   - put back from Trash (owner)
 *   purge   { recordId }   - delete forever from Trash (owner)
 */
export async function POST(req: NextRequest) {
  const caller = await getSignedInUser();
  if (!caller) return unauthorized();

  try {
    const { action, expenseId, recordId } = await req.json();
    const supabase = getSupabaseAdmin();

    if (action === "delete") {
      if (typeof expenseId !== "string") return NextResponse.json({ error: "expenseId required" }, { status: 400 });
      const { data: expense } = await supabase
        .from("expense_new")
        .select("org_id")
        .eq("id", expenseId)
        .maybeSingle();
      if (!expense) return NextResponse.json({ error: "Expense not found" }, { status: 404 });
      const role = await getOrgRole(caller.id, expense.org_id);
      if (role !== "owner" && role !== "admin") return forbidden();
      const error = await trashExpense(expenseId, expense.org_id, caller.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ success: true });
    }

    if (!["restore", "purge"].includes(action) || typeof recordId !== "string") {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    const { data: record } = await supabase
      .from("deleted_records")
      .select("id, org_id, snapshot")
      .eq("id", recordId)
      .eq("record_type", "expense")
      .maybeSingle();
    if (!record) return NextResponse.json({ error: "Not found in Trash" }, { status: 404 });
    if ((await getOrgRole(caller.id, record.org_id)) !== "owner") return forbidden();

    if (action === "restore") {
      const error = await restoreExpenseBundles([record.snapshot as ExpenseBundle]);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const { error } = await supabase.from("deleted_records").delete().eq("id", record.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Unexpected error in /api/trash/expenses:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
