import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireSupabase } from "../../../lib/supabase";
import { dispatchWorkerWorkflow } from "../../../lib/github";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = requireSupabase();
    const [{ data: chats, error }, { data: latest, error: syncError }] = await Promise.all([
      db.from("jarvis_chat_directory").select("jid,display_name,chat_type,delivery_supported,support_reason,last_synced_at").order("display_name"),
      db.from("jarvis_chat_sync_runs").select("sync_id,status,chats_found,error_message,updated_at").order("created_at", { ascending: false }).limit(1).maybeSingle()
    ]);
    if (error) throw new Error(error.message);
    if (syncError) throw new Error(syncError.message);
    return NextResponse.json({ success: true, chats: chats || [], sync: latest || null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : "Could not load chats." }, { status: 503 });
  }
}

export async function POST(_request: NextRequest) {
  try {
    const db = requireSupabase();
    const syncId = randomUUID();
    const { error } = await db.from("jarvis_chat_sync_runs").insert({ sync_id: syncId, status: "queued" });
    if (error) throw new Error(error.message);
    try {
      await dispatchWorkerWorkflow({ workflow: "sync-chats.yml", inputs: { sync_id: syncId } });
    } catch (e) {
      await db.from("jarvis_chat_sync_runs").update({
        status: "failed", error_message: e instanceof Error ? e.message : "Workflow dispatch failed.",
        updated_at: new Date().toISOString()
      }).eq("sync_id", syncId);
      throw e;
    }
    return NextResponse.json({ success: true, syncId });
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : "Could not start chat sync." }, { status: 400 });
  }
}
