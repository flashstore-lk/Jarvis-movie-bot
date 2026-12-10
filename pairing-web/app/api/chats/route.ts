
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireSupabase } from "../../../lib/supabase";
import { dispatchWorkerWorkflow } from "../../../lib/github";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SyncStatus = "queued" | "running" | "completed" | "failed";

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "An unexpected server error occurred.";
}

/**
 * GET /api/chats
 *
 * Returns:
 * - WhatsApp chat directory
 * - Latest chat synchronization status
 *
 * Incoming message bodies are never requested or returned here.
 */
export async function GET() {
  try {
    const db = requireSupabase();

    const [
      { data: chats, error: chatsError },
      { data: latestSync, error: syncError }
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
      throw new Error(
        `Could not load chat directory: ${chatsError.message}`
      );
    }

    if (syncError) {
      throw new Error(
        `Could not load chat sync status: ${syncError.message}`
      );
    }

    return NextResponse.json(
      {
        success: true,
        chats: chats ?? [],
        sync: latestSync ?? null
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
          Pragma: "no-cache"
        }
      }
    );
  } catch (error) {
    console.error("[Chats API] GET failed:", errorMessage(error));

    return NextResponse.json(
      {
        success: false,
        chats: [],
        sync: null,
        message: errorMessage(error)
      },
      { status: 503 }
    );
  }
}

/**
 * POST /api/chats
 *
 * Creates a chat-sync request and dispatches the
 * sync-chats.yml workflow in the Worker repository.
 */
export async function POST(_request: NextRequest) {
  let syncId: string | null = null;

  try {
    const db = requireSupabase();

    syncId = randomUUID();

    // Record the sync request before starting GitHub Actions.
    const { error: insertError } = await db
      .from("jarvis_chat_sync_runs")
      .insert({
        sync_id: syncId,
        status: "queued",
        chats_found: 0,
        error_message: null
      });

    if (insertError) {
      throw new Error(
        `Could not create chat sync request: ${insertError.message}`
      );
    }

    // Dispatch the Worker workflow.
    try {
      await dispatchWorkerWorkflow({
        workflow:
          process.env.WORKER_CHAT_SYNC_WORKFLOW || "sync-chats.yml",
        inputs: {
          sync_id: syncId
        }
      });
    } catch (dispatchError) {
      const message = errorMessage(dispatchError).slice(0, 900);

      // Mark this particular sync request as failed.
      const { error: updateError } = await db
        .from("jarvis_chat_sync_runs")
        .update({
          status: "failed" satisfies SyncStatus,
          error_message: message,
          updated_at: new Date().toISOString()
        })
        .eq("sync_id", syncId);

      if (updateError) {
        console.error(
          "[Chats API] Could not mark failed sync:",
          updateError.message
        );
      }

      throw new Error(
        `GitHub chat-sync workflow could not be started: ${message}`
      );
    }

    console.info(
      `[Chats API] Chat sync workflow dispatched: ${syncId}`
    );

    return NextResponse.json(
      {
        success: true,
        syncId,
        status: "queued",
        message: "WhatsApp chat synchronization has been queued."
      },
      { status: 202 }
    );
  } catch (error) {
    console.error("[Chats API] POST failed:", errorMessage(error));

    return NextResponse.json(
      {
        success: false,
        syncId,
        message: errorMessage(error)
      },
      { status: 503 }
    );
  }
}
