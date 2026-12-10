
import { NextResponse } from "next/server";
import { requireSupabase } from "../../../../lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = requireSupabase();

    const { data, error } = await db
      .from("jarvis_pairing_state")
      .select(
        "pairing_id,status,qr_data,pairing_code,account_jid,error_message,updated_at"
      )
      .eq("id", 1)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json(
      {
        success: true,
        ...(data || { status: "idle" }),
        connected: data?.status === "connected",
        account: data?.account_jid || null,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Could not read QR pairing status.",
      },
      { status: 503 }
    );
  }
}
