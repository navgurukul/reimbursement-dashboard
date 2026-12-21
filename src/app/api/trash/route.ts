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

  // ?type=user|expense loads that tab's records; counts for both tabs always come back.
  const type = req.nextUrl.searchParams.get("type");
  const supabase = getSupabaseAdmin();
  const countOf = (t: string) =>
    supabase
      .from("deleted_records")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("record_type", t);
  let listQuery = supabase
    .from("deleted_records")
    .select("id, record_type, record_id, title, subtitle, deleted_at, deleted_by, snapshot")
    .eq("org_id", orgId)
    .order("deleted_at", { ascending: false });
  if (type === "user" || type === "expense") listQuery = listQuery.eq("record_type", type);
  const [{ data, error }, userCount, expenseCount] = await Promise.all([
    listQuery,
    countOf("user"),
    countOf("expense"),
  ]);
  if (error) {
    console.error("trash list failed", error);
    return NextResponse.json({ error: "Could not load Trash" }, { status: 500 });
  }

  // Names for "created by" (the expense's owner) and "deleted by".
  const rows = data ?? [];
  const personIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.deleted_by, r.record_type === "expense" ? r.snapshot?.expense?.user_id : null])
        .filter((id): id is string => typeof id === "string")
    ),
  ];
  const { data: people } = personIds.length
    ? await getSupabaseAdmin().from("profiles").select("user_id, full_name, email").in("user_id", personIds)
    : { data: [] as { user_id: string; full_name: string | null; email: string | null }[] };
  const nameOf = (id?: string | null) => {
    const p = (people ?? []).find((x) => x.user_id === id);
    return p?.full_name || p?.email || null;
  };

  return NextResponse.json({
    counts: { user: userCount.count ?? 0, expense: expenseCount.count ?? 0 },
    records: rows.map((r) => ({
      status: r.record_type === "expense" ? r.snapshot?.expense?.status ?? null : null,
      amount: r.record_type === "expense" ? r.snapshot?.expense?.amount ?? null : null,
      expenseDate: r.record_type === "expense" ? r.snapshot?.expense?.date ?? null : null,
      createdBy: r.record_type === "expense" ? nameOf(r.snapshot?.expense?.user_id) : null,
      deletedBy: nameOf(r.deleted_by),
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
