import { NextRequest, NextResponse } from "next/server";
import { requireSupabase } from "../../../../lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function validJid(jid: string): boolean {
  return (
    /^\d{8,16}@s\.whatsapp\.net$/.test(jid) ||
    /^\d{5,25}-\d{5,25}@g\.us$/.test(jid)
  );
}

export async function GET() {
  try {
    const { data, error } = await requireSupabase()
      .from("jarvis_destinations")
      .select("id,label,wa_jid,is_default,created_at")
      .order("created_at", { ascending: true });

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json(
      {
        success: true,
        destinations: data || []
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0"
        }
      }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Could not load destinations."
      },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const label = String(body?.label || "").trim().slice(0, 80);
    const waJid = String(body?.waJid || "").trim();
    const makeDefault = body?.isDefault === true;

    if (!label || !validJid(waJid)) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Enter a destination label and a supported WhatsApp private-chat or group JID."
        },
        { status: 400 }
      );
    }

    const db = requireSupabase();

    const { data: chat, error: chatError } = await db
      .from("jarvis_chat_directory")
      .select("jid,display_name,delivery_supported")
      .eq("jid", waJid)
      .maybeSingle();

    if (chatError) {
      throw new Error(chatError.message);
    }

    if (!chat?.delivery_supported) {
      throw new Error(
        "This chat is not confirmed as a supported WhatsApp destination. Sync your chat directory first."
      );
    }

    const { data: destination, error: saveError } = await db
      .from("jarvis_destinations")
      .upsert(
        {
          label,
          wa_jid: waJid,
          is_default: false
        },
        {
          onConflict: "wa_jid"
        }
      )
      .select("id,label,wa_jid,is_default")
      .single();

    if (saveError || !destination) {
      throw new Error(
        saveError?.message || "Could not save destination."
      );
    }

    if (makeDefault) {
      const { error: clearError } = await db
        .from("jarvis_destinations")
        .update({ is_default: false })
        .eq("is_default", true);

      if (clearError) {
        throw new Error(
          `Destination saved, but the previous default could not be cleared: ${clearError.message}`
        );
      }

      const { error: defaultError } = await db
        .from("jarvis_destinations")
        .update({ is_default: true })
        .eq("id", destination.id);

      if (defaultError) {
        throw new Error(
          `Destination saved, but setting it as default failed: ${defaultError.message}`
        );
      }
    }

    const { data: finalDestination, error: readError } = await db
      .from("jarvis_destinations")
      .select("id,label,wa_jid,is_default")
      .eq("id", destination.id)
      .single();

    if (readError) {
      throw new Error(readError.message);
    }

    return NextResponse.json({
      success: true,
      destination: finalDestination
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Could not save destination."
      },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id") || "";

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid destination ID."
        },
        { status: 400 }
      );
    }

    const db = requireSupabase();

    const { error } = await db
      .from("jarvis_destinations")
      .delete()
      .eq("id", id);

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({
      success: true
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Could not remove destination."
      },
      { status: 400 }
    );
  }
}
