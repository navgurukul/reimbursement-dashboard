import { NextRequest, NextResponse } from "next/server";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import {
  ORG_MANAGER_ROLES,
  forbidden,
  getOrgRole,
  getSignedInUser,
  unauthorized,
} from "@/lib/server/auth";
import {
  deleteExpenseRows,
  loadExpenseBundles,
  restoreExpenseBundles,
  setAuthUserBanned,
  type UserSnapshot,
} from "@/lib/server/trash";

/**
 * Remove a member. Their profile details, role and expenses in this org are copied into
 * deleted_records first, so an owner can restore or permanently delete them from Trash.
 */
export async function POST(req: NextRequest) {
  const caller = await getSignedInUser();
  if (!caller) return unauthorized();

  try {
    const { orgId, memberId } = await req.json();
    if (typeof orgId !== "string" || typeof memberId !== "string") {
      return NextResponse.json({ error: "orgId and memberId required" }, { status: 400 });
    }
    const callerRole = await getOrgRole(caller.id, orgId);
    if (!callerRole || !ORG_MANAGER_ROLES.includes(callerRole)) return forbidden();

    const supabase = getSupabaseAdmin();
    const { data: member } = await supabase
      .from("organization_users")
      .select("id, user_id, role")
      .eq("id", memberId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!member) return NextResponse.json({ error: "Member not found" }, { status: 404 });
    if (member.role === "owner") return forbidden("Owners can't be removed");
    if (member.user_id === caller.id) return forbidden("You can't remove yourself");
    const userId = member.user_id as string;

    const { data: profile } = await supabase
      .from("profiles")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (!profile) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

    const { data: expenseRows, error: listError } = await supabase
      .from("expense_new")
      .select("id")
      .eq("org_id", orgId)
      .eq("user_id", userId);
    if (listError) return NextResponse.json({ error: listError.message }, { status: 500 });
    const expenseIds = (expenseRows ?? []).map((e) => e.id as string);

    const { bundles, error: loadError } = await loadExpenseBundles(expenseIds);
    if (loadError) return NextResponse.json({ error: loadError.message }, { status: 500 });

    // 1. Snapshot.
    const snapshot: UserSnapshot = { profile, role: member.role, expenses: bundles };
    const { data: record, error: insertError } = await supabase
      .from("deleted_records")
      .insert({
        org_id: orgId,
        record_type: "user",
        record_id: userId,
        title: profile.full_name || profile.email || "Unnamed user",
        subtitle: profile.email,
        snapshot,
        deleted_by: caller.id,
      })
      .select("id")
      .single();
    if (insertError) {
      console.error("remove-member: snapshot failed", insertError.message);
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }
    const undo = () => supabase.from("deleted_records").delete().eq("id", record.id);

    // 2. Their expenses in this org.
    const expenseError = await deleteExpenseRows(expenseIds);
    if (expenseError) {
      await undo();
      return NextResponse.json({ error: expenseError.message }, { status: 500 });
    }

    // 3. Access. The realtime DELETE on organization_users signs them out.
    const { error: memberError } = await supabase.from("organization_users").delete().eq("id", member.id);
    if (memberError) {
      await restoreExpenseBundles(bundles);
      await undo();
      return NextResponse.json({ error: memberError.message }, { status: 500 });
    }

    if (profile.email) {
      await supabase
        .from("invites")
        .delete()
        .eq("org_id", orgId)
        .eq("email", String(profile.email).toLowerCase());
    }

    // 4. Only when they belong to no other org: block sign-in and drop the profile.
    const [{ data: others }, { data: leftovers }] = await Promise.all([
      supabase.from("organization_users").select("id").eq("user_id", userId).limit(1),
      supabase.from("expense_new").select("id").eq("user_id", userId).limit(1),
    ]);
    if (!others?.length) {
      const banError = await setAuthUserBanned(userId, true);
      if (banError) console.error("remove-member: ban failed", banError.message);
      if (!leftovers?.length) {
        const { error } = await supabase.from("profiles").delete().eq("user_id", userId);
        if (error) console.error("remove-member: profile delete failed", error.message);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Unexpected error in /api/team/remove-member:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
