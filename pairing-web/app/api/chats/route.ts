import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireSupabase } from "../../../lib/supabase";
import { dispatchWorkerWorkflow } from "../../../lib/github";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = requireSupabase();

    const [
      { data: chats, error: chatsError },
      { data: latest, error: syncError }
    ] = await Promise.all([
      db
        .from("jarvis_chat_directory")
        .select(
          "jid,display_name,chat_type,delivery_supported,support_reason,last_synced_at"
        )
        .order("display_name", { ascending: true })
        .limit(1000),

      db
        .from("jarvis_chat_sync_runs")
        .select(
          "sync_id,status,chats_found,error_message,created_at,updated_at"
        )
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    ]);

    if (chatsError) {
      throw new Error(chatsError.message);
    }

    if (syncError) {
      throw new Error(syncError.message);
    }

    return NextResponse.json(
      {
        success: true,
        chats: chats || [],
        sync: latest || null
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
            : "Could not load WhatsApp chats."
      },
      { status: 503 }
    );
  }
}

export async function POST(_request: NextRequest) {
  const db = requireSupabase();
  const syncId = randomUUID();

  try {
    const { error: insertError } = await db
      .from("jarvis_chat_sync_runs")
      .insert({
        sync_id: syncId,
        status: "queued",
        chats_found: 0,
        error_message: null
      });

    if (insertError) {
      throw new Error(insertError.message);
    }

    try {
      await dispatchWorkerWorkflow({
        workflow:
          process.env.WORKER_CHAT_SYNC_WORKFLOW || "sync-chats.yml",
        inputs: {
          sync_id: syncId
        }
      });
    } catch (dispatchError) {
      const message =
        dispatchError instanceof Error
          ? dispatchError.message
          : "GitHub workflow dispatch failed.";

      await db
        .from("jarvis_chat_sync_runs")
        .update({
          status: "failed",
          error_message: message.slice(0, 900),
          updated_at: new Date().toISOString()
        })
        .eq("sync_id", syncId);

      throw new Error(
        `Could not start the chat sync workflow: ${message}`
      );
    }

    return NextResponse.json(
      {
        success: true,
        syncId,
        status: "queued",
        message: "WhatsApp chat sync workflow started."
      },
      { status: 202 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        syncId,
        message:
          error instanceof Error
            ? error.message
            : "Could not start WhatsApp chat sync."
      },
      { status: 503 }
    );
  }
}
