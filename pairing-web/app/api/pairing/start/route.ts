import { NextRequest, NextResponse } from "next/server";
import { startPairing } from "../../../../lib/pairing";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST() {
  try {
    const pairingId = await startPairing();
    return NextResponse.json({ success: true, pairingId, message: "Pairing workflow started. Waiting for QR code." }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not start pairing." }, { status: 409 });
  }
}
