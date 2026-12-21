import { NextRequest, NextResponse } from "next/server";

import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { forbidden, getOrgRole, getSignedInUser, unauthorized } from "@/lib/server/auth";

/** Everything in an organisation's Trash. Owners only. */
export async function GET(req: NextRequest) {
  const caller = await getSignedInUser();
  if (!caller) return unauthorized();

  const orgId = req.nextUrl.searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });
  if ((await getOrgRole(caller.id, orgId)) !== "owner") return forbidden();

  const { data, error } = await getSupabaseAdmin()
    .from("deleted_records")
    .select("id, record_type, record_id, title, subtitle, deleted_at, snapshot")
    .eq("org_id", orgId)
    .order("deleted_at", { ascending: false });
  if (error) {
    console.error("trash list failed", error);
    return NextResponse.json({ error: "Could not load Trash" }, { status: 500 });
  }

  return NextResponse.json({
    records: (data ?? []).map((r) => ({
      id: r.id,
      type: r.record_type,
      title: r.title,
      subtitle: r.subtitle,
      deletedAt: r.deleted_at,
      role: r.record_type === "user" ? r.snapshot?.role ?? null : null,
      expenseCount: r.record_type === "user" ? r.snapshot?.expenses?.length ?? 0 : 0,
    })),
  });
}
