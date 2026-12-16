import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { linkId, inviteId, email, userId } = await request.json();
    const hasLinkId = typeof linkId === "string" && linkId.length > 0;
    const hasInviteId = typeof inviteId === "string" && inviteId.length > 0;

    if (
      hasLinkId === hasInviteId ||
      typeof email !== "string" ||
      typeof userId !== "string"
    ) {
      return NextResponse.json(
        { error: "Provide either a link ID or invite ID, plus email and user ID" },
        { status: 400 }
      );
    }

    // Runs without a session (right after sign-up), so the service role is used. Only accept
    // a userId whose account has this email and was created in the last hour.
    const supabase = getSupabaseAdmin();
    const { data: authData, error: authError } =
      await supabase.auth.admin.getUserById(userId);
    const authUser = authData?.user;
    const createdAt = authUser?.created_at
      ? new Date(authUser.created_at).getTime()
      : Number.NaN;
    const accountAge = Date.now() - createdAt;
    if (
      authError ||
      !authUser ||
      authUser.email?.toLowerCase() !== email.trim().toLowerCase() ||
      !Number.isFinite(accountAge) ||
      accountAge < 0 ||
      accountAge > 60 * 60 * 1000
    ) {
      return NextResponse.json({ error: "Invalid sign-up" }, { status: 403 });
    }

    if (inviteId) {
      const { data: invite, error: inviteError } = await supabase
        .from("invites")
        .select("id, org_id, email, role, used")
        .eq("id", inviteId)
        .maybeSingle();

      if (inviteError) {
        console.error("Invite lookup error:", inviteError);
        return NextResponse.json(
          { error: "Failed to verify invitation" },
          { status: 500 }
        );
      }
      if (!invite || invite.used) {
        return NextResponse.json(
          { error: "Invalid or already used invitation" },
          { status: 400 }
        );
      }
      if (invite.email.toLowerCase() !== email.trim().toLowerCase()) {
        return NextResponse.json(
          { error: "This invitation belongs to a different email address" },
          { status: 403 }
        );
      }

      const { data: organization, error: organizationError } = await supabase
        .from("organizations")
        .select("slug")
        .eq("id", invite.org_id)
        .single();
      if (organizationError || !organization) {
        console.error("Invite organization lookup error:", organizationError);
        return NextResponse.json(
          { error: "Failed to load invited organization" },
          { status: 500 }
        );
      }

      const { data: membership, error: membershipLookupError } = await supabase
        .from("organization_users")
        .select("id")
        .eq("org_id", invite.org_id)
        .eq("user_id", userId)
        .maybeSingle();
      if (membershipLookupError) {
        console.error("Invite membership lookup error:", membershipLookupError);
        return NextResponse.json(
          { error: "Failed to verify organization membership" },
          { status: 500 }
        );
      }

      if (!membership) {
        const { error: membershipError } = await supabase
          .from("organization_users")
          .insert({
            org_id: invite.org_id,
            user_id: userId,
            role: invite.role,
          });
        if (membershipError) {
          console.error("Invite membership insert error:", membershipError);
          return NextResponse.json(
            { error: "Failed to join organization" },
            { status: 500 }
          );
        }
      }

      const { data: updatedInvite, error: updateError } = await supabase
        .from("invites")
        .update({ used: true })
        .eq("id", inviteId)
        .eq("used", false)
        .select("id")
        .maybeSingle();
      if (updateError || !updatedInvite) {
        console.error("Invite update error:", updateError);
        return NextResponse.json(
          { error: "Failed to complete invitation" },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        organizationSlug: organization.slug,
      });
    }

    // Check if link is valid
    const { data: inviteLink, error: linkError } = await supabase
      .from("invite_links")
      .select("*")
      .eq("id", linkId)
      .eq("is_active", true)
      .single();

    if (linkError || !inviteLink) {
      return NextResponse.json(
        { error: "Invalid or expired link" },
        { status: 400 }
      );
    }

    // Check expiry
    if (inviteLink.expires_at && new Date() > new Date(inviteLink.expires_at)) {
      return NextResponse.json({ error: "Link has expired" }, { status: 400 });
    }

    // Check usage limits
    if (inviteLink.max_uses && inviteLink.current_uses >= inviteLink.max_uses) {
      return NextResponse.json(
        { error: "Link usage limit reached" },
        { status: 400 }
      );
    }

    // Check if user is already a member of this organization
    const { data: existingMembership } = await supabase
      .from("organization_users")
      .select("id")
      .eq("org_id", inviteLink.org_id)
      .eq("user_id", userId)
      .single();

    if (existingMembership) {
      return NextResponse.json(
        { error: "User is already a member of this organization" },
        { status: 400 }
      );
    }

    // Check if email already used this link
    const { data: existingUsage } = await supabase
      .from("invite_link_usage")
      .select("id")
      .eq("invite_link_id", linkId)
      .eq("email", email)
      .single();

    if (existingUsage) {
      return NextResponse.json(
        { error: "This email has already used this invite link" },
        { status: 400 }
      );
    }

    // Wait for profile to be created and verify it exists
    let profileExists = false;
    let retries = 0;
    const maxRetries = 10; // Wait up to 5 seconds

    while (!profileExists && retries < maxRetries) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("user_id")
        .eq("user_id", userId)
        .single();

      if (profile) {
        profileExists = true;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 500));
        retries++;
      }
    }

    if (!profileExists) {
      return NextResponse.json(
        { error: "Profile creation failed. Please try again." },
        { status: 500 }
      );
    }

    // Start transaction-like operations
    try {
      // 1. Record the usage
      const { error: usageError } = await supabase
        .from("invite_link_usage")
        .insert({
          invite_link_id: linkId,
          email: email,
          user_id: userId,
          status: "completed",
        });

      if (usageError) {
        console.error("Usage insert error:", usageError);
        throw usageError;
      }

      // 2. Add user to organization
      const { error: membershipError } = await supabase
        .from("organization_users")
        .insert({
          org_id: inviteLink.org_id,
          user_id: userId,
          role: inviteLink.role,
        });

      if (membershipError) {
        console.error("Membership insert error:", membershipError);
        throw membershipError;
      }

      // 3. Increment usage count
      const { error: updateError } = await supabase
        .from("invite_links")
        .update({
          current_uses: inviteLink.current_uses + 1,
        })
        .eq("id", linkId);

      if (updateError) {
        console.error("Usage count update error:", updateError);
        throw updateError;
      }

      return NextResponse.json({
        success: true,
        message: "Successfully joined organization",
      });
    } catch (dbError: any) {
      console.error("Database error during organization join:", dbError);
      return NextResponse.json(
        { error: "Failed to join organization: " + dbError.message },
        { status: 500 }
      );
    }
  } catch (error: any) {
    console.error("Error in use-link-signup API:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
