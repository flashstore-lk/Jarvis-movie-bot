import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSupabase } from "../../../lib/supabase";
import { dispatchWorkerWorkflow } from "../../../lib/github";
import { mediaProvider } from "../../../lib/media-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const validJid = (jid: string) => /^\d{8,16}@s\.whatsapp\.net$/.test(jid) || /^\d{5,25}-\d{5,25}@g\.us$/.test(jid) || /^\d{5,25}@lid$/.test(jid);
const validQuality = (quality: string) => /^(360p|480p|720p|1080p)$/i.test(quality);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const title = String(body?.title || "").trim().slice(0, 240);
    const movieUrl = String(body?.movieUrl || "").trim();
    const resolverUrl = String(body?.resolverUrl || "").trim();
    const quality = String(body?.quality || "").trim().toLowerCase();
    const targetJid = String(body?.targetJid || "").trim();
    if (!title || !validQuality(quality) || !validJid(targetJid)) {
      return NextResponse.json({ success: false, message: "Movie, quality, and valid WhatsApp destination are required." }, { status: 400 });
    }
    const movie = new URL(movieUrl);
    const resolver = new URL(resolverUrl);
    if (movie.protocol !== "https:" || movie.hostname.replace(/^www\./, "") !== "cinesubz.net" || !movie.pathname.startsWith("/movies/")) throw new Error("Invalid CineSubz movie URL.");
    if (resolver.protocol !== "https:" || resolver.hostname.replace(/^www\./, "") !== "cinesubz.net" || resolver.username || resolver.password) throw new Error("Invalid CineSubz quality link.");
    const db = requireSupabase();
    const { data: savedDestination, error: destinationError } = await db.from("jarvis_destinations").select("wa_jid").eq("wa_jid", targetJid).maybeSingle();
    if (destinationError) throw new Error(destinationError.message);
    if (!savedDestination) throw new Error("Choose a WhatsApp destination saved in website settings.");
    const verifiedLinks = await mediaProvider.getAuthorizedLinks(movie.toString());
    const verifiedSelection = verifiedLinks.find((link) => link.url === resolver.toString());
    if (!verifiedSelection) throw new Error("The selected quality link is not part of this CineSubz movie.");
    const labelQuality = verifiedSelection.label.match(/(?:^|\D)(360|480|720|1080)\s*p?(?:\D|$)/i)?.[1];
    if (labelQuality && `${labelQuality}p` !== quality) throw new Error("Selected quality does not match the CineSubz link label.");

    const jobId = randomUUID();
    const { error } = await db.from("download_jobs").insert({
      job_id: jobId,
      title,
      movie_url: movie.toString(),
      resolver_url: resolver.toString(),
      quality,
      wa_jid: targetJid,
      requested_by: "website-owner",
      status: "queued",
      progress: 0,
      progress_message: "Waiting in queue",
    });
    if (error) throw new Error(`Could not create job: ${error.message}`);

    const { data: firstJob, error: claimError } = await db.rpc("jarvis_claim_next_job");
    if (claimError) throw new Error(`Could not claim queue: ${claimError.message}`);
    let nextJob = typeof firstJob === "string" ? firstJob : null;
    let requestDispatchError: string | null = null;
    while (nextJob) {
      try {
        await dispatchWorkerWorkflow({ workflow: process.env.WORKER_DELIVERY_WORKFLOW || "deliver.yml", inputs: { job_id: nextJob } });
        break;
      } catch (dispatchError) {
        const message = dispatchError instanceof Error ? dispatchError.message : "Workflow dispatch failed";
        if (nextJob === jobId) requestDispatchError = message;
        const { data: following, error: releaseError } = await db.rpc("jarvis_release_and_claim_next", { p_job_id: nextJob, p_status: "failed", p_error: message });
        if (releaseError) throw new Error(`${message}; queue recovery failed: ${releaseError.message}`);
        nextJob = typeof following === "string" ? following : null;
      }
    }
    if (requestDispatchError) {
      return NextResponse.json({ success: true, jobId, queued: false, message: "The job was recorded but GitHub Actions could not be started. Check Worker repository access and retry." }, { status: 202 });
    }
    return NextResponse.json({ success: true, jobId, queued: true }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not queue this movie." }, { status: 400 });
  }
}

export async function GET() {
  try {
    const db = requireSupabase();
    const { data, error } = await db.from("download_jobs").select("job_id,title,quality,wa_jid,status,progress,progress_message,error_message,created_at,updated_at").order("created_at", { ascending: false }).limit(50);
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, jobs: data || [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Could not load job history." }, { status: 503 });
  }
}
