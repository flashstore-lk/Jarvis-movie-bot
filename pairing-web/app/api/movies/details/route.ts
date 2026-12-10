import { NextRequest, NextResponse } from "next/server";
import { mediaProvider } from "../../../../lib/media-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const url = (request.nextUrl.searchParams.get("url") || "").trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname.replace(/^www\./, "") !== "cinesubz.net" || !parsed.pathname.startsWith("/movies/")) {
      return NextResponse.json({ success: false, message: "Invalid CineSubz movie URL." }, { status: 400 });
    }
    const movie = await mediaProvider.getDetails(url);
    if (!movie) return NextResponse.json({ success: false, message: "Movie details were not found." }, { status: 404 });
    const qualities = movie.downloadLinks?.length
      ? movie.downloadLinks
      : await mediaProvider.getAuthorizedLinks(url);
    return NextResponse.json({ success: true, movie, qualities }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not load movie details." }, { status: 502 });
  }
}
