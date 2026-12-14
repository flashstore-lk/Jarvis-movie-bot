import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSupabase } from "../../../lib/supabase";
import { dispatchWorkerWorkflow } from "../../../lib/github";
import { mediaProvider } from "../../../lib/media-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const validJid = (jid: string): boolean =>
  /^\d{8,16}@s\.whatsapp\.net$/.test(jid) ||
  /^\d{5,25}-\d{5,25}@g\.us$/.test(jid);

const validQuality = (quality: string): boolean =>
  /^(360p|480p|720p|1080p)$/.test(quality);

function cineSubzMovieUrl(value: string): URL {
  const url = new URL(value);

  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase().replace(/^www\./, "") !== "cinesubz.net" ||
    url.username ||
    url.password ||
    url.port ||
    !url.pathname.startsWith("/movies/")
  ) {
    throw new Error("Invalid CineSubz movie URL.");
  }

  return url;
}

function cineSubzResolverUrl(value: string): URL {
  const url = new URL(value);

  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase().replace(/^www\./, "") !== "cinesubz.net" ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error("Invalid CineSubz quality link.");
  }

  return url;
}

export async function POST(request: NextRequest) {
  let jobId: string | null = null;

  try {
    const body = await request.json();

    const title = String(body?.title || "").trim().slice(0, 240);
    const movieUrlValue = String(body?.movieUrl || "").trim();
    const resolverUrlValue = String(body?.resolverUrl || "").trim();
    const quality = String(body?.quality || "").trim().toLowerCase();
    const targetJid = String(body?.targetJid || "").trim();

    if (!title || !movieUrlValue || !resolverUrlValue) {
      return NextResponse.json(
        {
          success: false,
          message: "Movie title and CineSubz links are required."
        },
        { status: 400 }
      );
    }

    if (!validQuality(quality)) {
      return NextResponse.json(
        {
          success: false,
          message: "Choose a supported quality: 360p, 480p, 720p, or 1080p."
        },
        { status: 400 }
      );
    }

    if (!validJid(targetJid)) {
      return NextResponse.json(
        {
          success: false,
          message: "This WhatsApp destination is not supported."
        },
        { status: 400 }
      );
    }

    const movieUrl = cineSubzMovieUrl(movieUrlValue);
    const resolverUrl = cineSubzResolverUrl(resolverUrlValue);

    const db = requireSupabase();

    const [
      { data: savedDestination, error: destinationError },
      { data: directoryEntry, error: directoryError }
    ] = await Promise.all([
      db
        .from("jarvis_destinations")
        .select("wa_jid")
        .eq("wa_jid", targetJid)
        .maybeSingle(),

      db
        .from("jarvis_chat_directory")
        .select("jid,delivery_supported")
        .eq("jid", targetJid)
        .maybeSingle()
    ]);

    if (destinationError) {
      throw new Error(destinationError.message);
    }

    if (directoryError) {
      throw new Error(directoryError.message);
    }

    if (!savedDestination) {
      throw new Error(
        "Save this WhatsApp destination in the website before sending."
      );
    }

    if (!directoryEntry?.delivery_supported) {
      throw new Error(
        "This destination is not confirmed as deliverable. Sync WhatsApp chats and select a supported chat or group."
      );
    }

    // Re-check the selected quality against CineSubz immediately
    // before adding the delivery job to the queue.
    const verifiedLinks = await mediaProvider.getAuthorizedLinks(
      movieUrl.toString()
    );

    const verifiedSelection = verifiedLinks.find(
      (link) => link.url === resolverUrl.toString()
    );

    if (!verifiedSelection) {
      throw new Error(
        "The selected quality link is no longer available for this CineSubz movie."
      );
    }

    const labelQuality = verifiedSelection.label.match(
      /(?:^|\D)(360|480|720|1080)\s*p?(?:\D|$)/i
    )?.[1];

    if (!labelQuality || `${labelQuality}p` !== quality) {
      throw new Error(
        "The selected quality does not match the verified CineSubz link."
      );
    }

    // Age-rated titles wait for an admin decision instead of being queued.
    const reviewRequired = await mediaProvider.requiresReview(
      movieUrl.toString()
    );

    jobId = randomUUID();

    const { error: insertError } = await db
      .from("download_jobs")
      .insert({
        job_id: jobId,
        title,
        movie_url: movieUrl.toString(),
        resolver_url: resolverUrl.toString(),
        quality,
        wa_jid: targetJid,
        requested_by: "website-owner",
        status: reviewRequired ? "pending_review" : "queued",
        review_reason: reviewRequired ? "age-rated title" : null,
        progress: 0,
        progress_message: reviewRequired
          ? "Waiting for admin approval"
          : "Waiting in queue"
      });

    if (insertError) {
      throw new Error(
        `Could not create delivery job: ${insertError.message}`
      );
    }

    if (reviewRequired) {
      return NextResponse.json(
        {
          success: true,
          jobId,
          queued: false,
          needsReview: true,
          message:
            "This title is age-rated, so it is waiting for admin approval before delivery."
        },
        { status: 202 }
      );
    }

    const { data: firstJob, error: claimError } = await db.rpc(
      "jarvis_claim_next_job"
    );

    if (claimError) {
      // The job remains queued. A later queue claim can process it.
      return NextResponse.json(
        {
          success: true,
          jobId,
          queued: true,
          message:
            "Job saved, but the delivery queue could not be claimed yet. Check the worker status."
        },
        { status: 202 }
      );
    }

    let nextJob =
      typeof firstJob === "string" ? firstJob : null;

    let requestedJobDispatchFailed = false;

    while (nextJob) {
      try {
        await dispatchWorkerWorkflow({
          workflow:
            process.env.WORKER_DELIVERY_WORKFLOW || "deliver.yml",
          inputs: {
            job_id: nextJob
          }
        });

        break;
      } catch (dispatchError) {
        const message =
          dispatchError instanceof Error
            ? dispatchError.message
            : "GitHub workflow dispatch failed.";

        if (nextJob === jobId) {
          requestedJobDispatchFailed = true;
        }

        const { data: followingJob, error: releaseError } =
          await db.rpc("jarvis_release_and_claim_next", {
            p_job_id: nextJob,
            p_status: "failed",
            p_error: message
          });

        if (releaseError) {
          throw new Error(
            `Workflow dispatch failed and queue recovery failed: ${releaseError.message}`
          );
        }

        nextJob =
          typeof followingJob === "string"
            ? followingJob
            : null;
      }
    }

    if (requestedJobDispatchFailed) {
      return NextResponse.json(
        {
          success: true,
          jobId,
          queued: false,
          message:
            "The job was recorded, but GitHub Actions could not start its worker. Check the Worker repository workflow permissions."
        },
        { status: 202 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        jobId,
        queued: true,
        message: "Movie delivery job added to the queue."
      },
      { status: 202 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        jobId,
        message:
          error instanceof Error
            ? error.message
            : "Could not queue this movie."
      },
      { status: 400 }
    );
  }
}

export async function GET() {
  try {
    const db = requireSupabase();

    const { data, error } = await db
      .from("download_jobs")
      .select(
        "job_id,title,quality,wa_jid,status,progress,progress_message,error_message,review_reason,created_at,updated_at"
      )
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json(
      {
        success: true,
        jobs: data || []
      },
      {
        headers: {
          "Cache-Control": "no-store"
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
            : "Could not load job history."
      },
      { status: 503 }
    );
  }
}
