const API = "https://api.github.com";

export async function dispatchWorkerWorkflow(input: {
  workflow: string;
  inputs: Record<string, string>;
}) {
  const token = process.env.WORKER_GITHUB_TOKEN;
  const repository = process.env.WORKER_REPOSITORY || "masterhub206-wq/jarvis-worker";
  const ref = process.env.WORKER_BRANCH || "main";
  if (!token) throw new Error("WORKER_GITHUB_TOKEN is not configured on Vercel.");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error("WORKER_REPOSITORY is invalid.");

  const response = await fetch(`${API}/repos/${repository}/actions/workflows/${encodeURIComponent(input.workflow)}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      "User-Agent": "JARVIS-Movie-App",
    },
    body: JSON.stringify({ ref, inputs: input.inputs }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== 204) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(`GitHub workflow dispatch failed (${response.status}): ${detail}`);
  }
}
