import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchWorkerWorkflow } from "./github";

// Claim the next queued job (if the WhatsApp session is free) and start its
// GitHub Actions worker. Mirrors the loop used when a job is first created.
export async function startNextQueuedJob(
  db: SupabaseClient
): Promise<void> {
  const { data: firstJob, error: claimError } = await db.rpc(
    "jarvis_claim_next_job"
  );

  if (claimError) return; // job stays queued; a later claim picks it up

  let nextJob = typeof firstJob === "string" ? firstJob : null;

  while (nextJob) {
    try {
      await dispatchWorkerWorkflow({
        workflow:
          process.env.WORKER_DELIVERY_WORKFLOW || "deliver.yml",
        inputs: { job_id: nextJob }
      });

      return;
    } catch (dispatchError) {
      const message =
        dispatchError instanceof Error
          ? dispatchError.message
          : "GitHub workflow dispatch failed.";

      const { data: followingJob, error: releaseError } = await db.rpc(
        "jarvis_release_and_claim_next",
        { p_job_id: nextJob, p_status: "failed", p_error: message }
      );

      if (releaseError) {
        throw new Error(
          `Workflow dispatch failed and queue recovery failed: ${releaseError.message}`
        );
      }

      nextJob = typeof followingJob === "string" ? followingJob : null;
    }
  }
}
