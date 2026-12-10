import { NextRequest, NextResponse } from "next/server";
import { mediaProvider } from "../../../../lib/media-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get("q") || "").trim();
  if (query.length < 2 || query.length > 100) {
    return NextResponse.json({ success: false, message: "Enter a movie name or IMDb ID." }, { status: 400 });
  }
  try {
    // Search CineSubz for both titles and IMDb identifiers; movie discovery
    // never falls back to a different catalogue provider.
    const movies = await mediaProvider.search(query, 1);
    return NextResponse.json({ success: true, movies }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Movie search failed." }, { status: 502 });
  }
}
