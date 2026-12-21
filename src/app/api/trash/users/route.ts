import { NextRequest, NextResponse } from "next/server";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { forbidden, getOrgRole, getSignedInUser, unauthorized } from "@/lib/server/auth";
import {
  expenseTrashLabel,
  restoreExpenseBundles,
  setAuthUserBanned,
  type UserSnapshot,
} from "@/lib/server/trash";

/**
 * Trash actions for a deleted team member (owners only).
 *   restore - profile, role and sign-in come back; with restoreExpenses their expenses do too,
 *             otherwise each expense stays in Trash as its own item
 *   purge   - delete them for good
 */
export async function POST(req: NextRequest) {
  const caller = await getSignedInUser();
  if (!caller) return unauthorized();

  try {
    const { action, recordId, restoreExpenses } = await req.json();
    if (!["restore", "purge"].includes(action) || typeof recordId !== "string") {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: record } = await supabase
      .from("deleted_records")
      .select("id, org_id, record_id, snapshot")
      .eq("id", recordId)
      .eq("record_type", "user")
      .maybeSingle();
    if (!record) return NextResponse.json({ error: "Not found in Trash" }, { status: 404 });
    if ((await getOrgRole(caller.id, record.org_id)) !== "owner") return forbidden();

    const userId = record.record_id as string;
    const snap = record.snapshot as UserSnapshot;

    if (action === "restore") {
      if (snap.profile) {
        const { error } = await supabase.from("profiles").upsert(snap.profile, { onConflict: "user_id" });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const { data: existing } = await supabase
        .from("organization_users")
        .select("id")
        .eq("org_id", record.org_id)
        .eq("user_id", userId)
        .limit(1);
      if (!existing?.length) {
        const { error } = await supabase
          .from("organization_users")
          .insert({ org_id: record.org_id, user_id: userId, role: snap.role || "member" });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      }
      const banError = await setAuthUserBanned(userId, false);
      if (banError) console.error("restore user: unban failed", banError.message);

      if (restoreExpenses) {
        const error = await restoreExpenseBundles(snap.expenses);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      } else if (snap.expenses.length) {
        const { error } = await supabase.from("deleted_records").insert(
          snap.expenses.map((bundle) => ({
            org_id: record.org_id,
            record_type: "expense",
            record_id: bundle.expense.id,
            ...expenseTrashLabel(bundle.expense, snap.profile?.full_name || snap.profile?.email),
            snapshot: bundle,
            deleted_by: caller.id,
          }))
        );
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      }

      await supabase.from("deleted_records").delete().eq("id", record.id);
      return NextResponse.json({ success: true });
    }

    // purge
    await supabase.from("deleted_records").delete().eq("id", record.id);

    // Remove the account itself only when they belong to nothing else.
    const [{ data: memberships }, { data: expenses }, { data: otherTrash }] = await Promise.all([
      supabase.from("organization_users").select("id").eq("user_id", userId).limit(1),
      supabase.from("expense_new").select("id").eq("user_id", userId).limit(1),
      supabase.from("deleted_records").select("id").eq("record_type", "user").eq("record_id", userId).limit(1),
    ]);
    if (!memberships?.length && !expenses?.length && !otherTrash?.length) {
      await supabase.from("invite_link_usage").delete().eq("user_id", userId);
      await supabase.from("profiles").delete().eq("user_id", userId);
      const { error } = await supabase.auth.admin.deleteUser(userId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Unexpected error in /api/trash/users:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
