import { NextRequest, NextResponse } from "next/server";
import { startPairing } from "../../../../lib/pairing";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const phoneNumber = String(body?.phoneNumber || "").replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(phoneNumber)) return NextResponse.json({ success: false, message: "Enter a valid phone number with country code." }, { status: 400 });
    const pairingId = await startPairing(phoneNumber);
    return NextResponse.json({ success: true, pairingId, message: "Pairing code workflow started." }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not start pairing." }, { status: 409 });
  }
}
