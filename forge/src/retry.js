// Retries a Jira call that was rate limited (429) or briefly unavailable (503). No Forge imports, so tests can run it.
// The workflow validator uses a tighter policy (VALIDATOR_RETRY: one retry, Retry-After capped at 1 s) so a rate
// limited site cannot hold a transition for long.
const RETRYABLE = new Set([429, 503]);
const MAX_RETRIES = 3;
const CAP_MS = 2000;
export const VALIDATOR_RETRY = Object.freeze({ maxRetries: 1, capMs: 1000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function retryDelay(res, attempt, capMs = CAP_MS) {
  const after = Number(res.headers?.get?.('Retry-After'));
  if (Number.isFinite(after) && after > 0) return Math.min(after * 1000, capMs);
  return Math.min(250 * 2 ** attempt, capMs);
}

export async function withRetry(send, { wait = sleep, maxRetries = MAX_RETRIES, capMs = CAP_MS } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (!RETRYABLE.has(res.status) || attempt >= maxRetries) return res;
    await wait(retryDelay(res, attempt, capMs));
  }
}
