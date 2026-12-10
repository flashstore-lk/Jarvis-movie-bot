import { NextRequest, NextResponse } from "next/server";
import { requireSupabase } from "../../../../lib/supabase";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const validJid = (jid: string) => /^\d{8,16}@s\.whatsapp\.net$/.test(jid) || /^\d{5,25}-\d{5,25}@g\.us$/.test(jid) || /^\d{5,25}@lid$/.test(jid);
export async function GET() {
  try {
    const { data, error } = await requireSupabase().from("jarvis_destinations").select("id,label,wa_jid,is_default,created_at").order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, destinations: data || [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not load destinations." }, { status: 503 });
  }
}
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const label = String(body?.label || "").trim().slice(0, 80);
    const waJid = String(body?.waJid || "").trim();
    const makeDefault = Boolean(body?.isDefault);
    if (!label || !validJid(waJid)) return NextResponse.json({ success: false, message: "Enter a label and valid WhatsApp chat/group JID." }, { status: 400 });
    const db = requireSupabase();
    if (makeDefault) {
      const { error } = await db.from("jarvis_destinations").update({ is_default: false }).eq("is_default", true);
      if (error) throw new Error(error.message);
    }
    const { data, error } = await db.from("jarvis_destinations").upsert({ label, wa_jid: waJid, is_default: makeDefault }, { onConflict: "wa_jid" }).select("id,label,wa_jid,is_default").single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, destination: data });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not save destination." }, { status: 400 });
  }
}
export async function DELETE(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ success: false, message: "Invalid destination ID." }, { status: 400 });
    const { error } = await requireSupabase().from("jarvis_destinations").delete().eq("id", id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not remove destination." }, { status: 400 });
  }
}
