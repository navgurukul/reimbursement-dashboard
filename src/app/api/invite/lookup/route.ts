import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * Looks up an invite token for the invite and sign-up pages, which run before the visitor is
 * signed in. With row-level security on, anonymous visitors cannot read invite tables, so the
 * look-up happens here by exact token only and returns just what those pages show.
 *
 * GET /api/invite/lookup?token=<uuid>
 *   { type: "link", link: {...invite_links row without created_by, organization: { name, slug }} }
 *   { type: "invite", invite: { id, email, org_id, role, used } }
 *   404 when the token matches neither.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(token)) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();

  const { data: link } = await admin
    .from("invite_links")
    .select(
      "id, org_id, role, expires_at, max_uses, current_uses, is_active, created_at, organization:organizations!org_id(name, slug)"
    )
    .eq("id", token)
    .eq("is_active", true)
    .maybeSingle();
  if (link) return NextResponse.json({ type: "link", link });

  const { data: invite } = await admin
    .from("invites")
    .select("id, email, org_id, role, used")
    .eq("id", token)
    .maybeSingle();
  if (invite) return NextResponse.json({ type: "invite", invite });

  return NextResponse.json({ error: "Not found" }, { status: 404 });
}
