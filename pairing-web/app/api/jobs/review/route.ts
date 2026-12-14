import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSupabase } from "../../../../lib/supabase";
import { startNextQueuedJob } from "../../../../lib/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function adminKeyMatches(provided: string): boolean {
  const expected = process.env.ADMIN_REVIEW_KEY || "";

  if (!expected || !provided) return false;

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);

  return a.length === b.length && timingSafeEqual(a, b);
}

// Admin decision for an age-rated title waiting in 'pending_review'.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const jobId = String(body?.jobId || "").trim();
    const decision = String(body?.decision || "").trim();
    const adminKey = String(body?.adminKey || "");

    if (!process.env.ADMIN_REVIEW_KEY) {
      return NextResponse.json(
        { success: false, message: "ADMIN_REVIEW_KEY is not configured." },
        { status: 503 }
      );
    }

    if (!adminKeyMatches(adminKey)) {
      return NextResponse.json(
        { success: false, message: "Invalid admin key." },
        { status: 403 }
      );
    }

    if (
      !/^[0-9a-f-]{36}$/i.test(jobId) ||
      !["approve", "reject"].includes(decision)
    ) {
      return NextResponse.json(
        { success: false, message: "Invalid review request." },
        { status: 400 }
      );
    }

    const db = requireSupabase();
    const approve = decision === "approve";

    // Only a job still waiting for review can be decided, exactly once.
    const { data, error } = await db
      .from("download_jobs")
      .update({
        status: approve ? "queued" : "rejected",
        progress_message: approve
          ? "Approved by admin, waiting in queue"
          : "Rejected by admin",
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq("job_id", jobId)
      .eq("status", "pending_review")
      .select("job_id")
      .maybeSingle();

    if (error) throw new Error(error.message);

    if (!data) {
      return NextResponse.json(
        { success: false, message: "This job is not waiting for review." },
        { status: 409 }
      );
    }

    if (approve) await startNextQueuedJob(db);

    return NextResponse.json({
      success: true,
      message: approve ? "Approved and queued." : "Rejected."
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error ? error.message : "Review failed."
      },
      { status: 400 }
    );
  }
}
