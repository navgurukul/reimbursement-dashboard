// src/app/api/invite/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { createSmtpTransport, smtpFrom } from "@/lib/server/smtp";
import {
  INVITABLE_ROLES,
  ORG_MANAGER_ROLES,
  forbidden,
  getOrgRole,
  getSignedInUser,
  unauthorized,
  type OrgRole,
} from "@/lib/server/auth";

const transporter = createSmtpTransport();

export async function POST(req: NextRequest) {
  const caller = await getSignedInUser();
  if (!caller) return unauthorized();

  try {
    const { email, role, orgId, orgName } = await req.json();

    // Validate request
    if (!email || !role || !orgId || !orgName) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    if (!INVITABLE_ROLES.includes(role as OrgRole)) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    const callerRole = await getOrgRole(caller.id, orgId);
    if (!callerRole || !ORG_MANAGER_ROLES.includes(callerRole)) return forbidden();


    // Create the invite in the database (caller checked above; this route has no user session
    // client, so the service role is used)
    const { data: inviteRow, error: inviteError } = await getSupabaseAdmin()
      .from("invites")
      .insert([{ org_id: orgId, email, role }])
      .select()
      .single();

    if (inviteError || !inviteRow) {
      console.error("Error creating invite:", inviteError);
      throw inviteError ?? new Error("Failed to create invite");
    }

    // Build the sign-up URL with the invite token
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";
    const signupUrl = `${baseUrl}/auth/signup?token=${inviteRow.id}`;

    // Email content with responsive HTML template
    const mailOptions = {
      from: smtpFrom(),
      to: email,
      subject: `You've been invited to join ${orgName} on the Reimbursement App`,
      text: `You've been invited to join ${orgName} as a ${role} on the Reimbursement App. Click here to accept: ${signupUrl}`,
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Invitation to join ${orgName}</title>
          <style>
            body {
              font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
              line-height: 1.6;
              color: #333;
              margin: 0;
              padding: 0;
            }
            .container {
              max-width: 600px;
              margin: 0 auto;
              padding: 20px;
            }
            .header {
              background-color: #4f46e5;
              padding: 20px;
              text-align: center;
              border-radius: 8px 8px 0 0;
            }
            .header h1 {
              color: white;
              margin: 0;
              font-size: 24px;
            }
            .content {
              background-color: #ffffff;
              padding: 20px;
              border: 1px solid #e5e7eb;
              border-top: none;
              border-radius: 0 0 8px 8px;
            }
            .button {
              display: inline-block;
              background-color: #4f46e5;
              color: white;
              text-color: white;
              text-decoration: none;
              padding: 12px 24px;
              border-radius: 4px;
              margin: 20px 0;
              font-weight: 500;
            }
            .footer {
              text-align: center;
              margin-top: 20px;
              font-size: 12px;
              color: #6b7280;
            }
            @media screen and (max-width: 600px) {
              .container {
                width: 100%;
              }
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <h1>You've been invited!</h1>
            </div>
            <div class="content">
              <p>Hello,</p>
              <p>You've been invited to join <strong>${orgName}</strong> as a <strong>${role}</strong> on the Reimbursement App.</p>
              <p>Click the button below to accept the invitation and create your account:</p>
              <p style="text-align: center;">
                <a href="${signupUrl}" class="button" style="color: white; font-size: 16px; font-weight: bold;">Accept Invitation</a>
              </p>
              <p>Or copy and paste this link into your browser:</p>
              <p style="word-break: break-all;">${signupUrl}</p>
              <p>This invite link will expire in 7 days.</p>
              <p>If you have any questions, please contact the organization administrator.</p>
            </div>
            <div class="footer">
              <p>This is an automated message, please do not reply directly to this email.</p>
            </div>
          </div>
        </body>
        </html>
      `,
    };

    try {
      // Send the email using Nodemailer
      const info = await transporter.sendMail(mailOptions);

      return NextResponse.json({
        success: true,
        inviteId: inviteRow.id,
        inviteUrl: signupUrl,
        message: "Invitation email sent successfully",
      });
    } catch (emailError: any) {
      console.error("Error sending email with Nodemailer:", emailError);

      // Even if email fails, we'll still return the invite ID
      // as the invite was created in the database
      return NextResponse.json(
        {
          success: false,
          inviteId: inviteRow.id,
          error: `Invite created but email failed: ${emailError.message}`,
        },
        { status: 500 }
      );
    }
  } catch (error: any) {
    console.error("Error processing invitation:", error);
    return NextResponse.json(
      { error: error.message || "Failed to process invitation" },
      { status: 500 }
    );
  }
}
