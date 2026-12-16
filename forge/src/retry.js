// Retries a Jira call that was rate limited (429) or briefly unavailable (503). No Forge imports, so tests can run it.
const RETRYABLE = new Set([429, 503]);
const MAX_RETRIES = 3;
const CAP_MS = 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function retryDelay(res, attempt) {
  const after = Number(res.headers?.get?.('Retry-After'));
  if (Number.isFinite(after) && after > 0) return Math.min(after * 1000, CAP_MS);
  return Math.min(250 * 2 ** attempt, CAP_MS);
}

export async function withRetry(send, { wait = sleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (!RETRYABLE.has(res.status) || attempt >= MAX_RETRIES) return res;
    await wait(retryDelay(res, attempt));
  }
}
