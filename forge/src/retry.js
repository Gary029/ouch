// Retries a Jira call that was rate limited (429) or briefly unavailable (503). No Forge imports, so tests can run it.
//
// Only idempotent requests are retried (GET, HEAD, PUT, DELETE, and the read-only JQL search POST): Atlassian says
// "Retry only idempotent requests", so a POST that creates something (a comment, a transition) is sent once.
// Retry-After is honoured up to capMs (10 s by default); without it, exponential backoff with jitter (x0.7-1.3).
// The delay after a Retry-After is never shorter than Jira asked for (jitter only adds), unless capMs is lower.
// The workflow validator uses a tighter policy (VALIDATOR_RETRY: one retry, Retry-After capped at 1 s) so a rate
// limited site cannot hold a transition for long: its own 15 s deadline stays in charge.
const RETRYABLE = new Set([429, 503]);
const MAX_RETRIES = 3;
export const CAP_MS = 10000;
const BASE_MS = 250;
export const VALIDATOR_RETRY = Object.freeze({ maxRetries: 1, capMs: 1000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
/** POST endpoints that only read (JQL search): safe to send again. */
const READ_ONLY_POST = [/^\/rest\/api\/3\/search\/jql(\?|$)/];

/** Whether a request may be sent again after a 429/503. */
export function isIdempotent(method = 'GET', path = '') {
  const m = String(method || 'GET').toUpperCase();
  if (IDEMPOTENT.has(m)) return true;
  return m === 'POST' && READ_ONLY_POST.some((re) => re.test(String(path)));
}

/**
 * How long to wait before attempt `attempt + 1` (ms). random() in [0, 1) gives the jitter.
 *   Retry-After (seconds): that long, plus up to 20 %, at most capMs.
 *   none: 250 ms x 2^attempt, x0.7-1.3, at most capMs.
 */
export function retryDelay(res, attempt, capMs = CAP_MS, random = Math.random) {
  const after = Number(res.headers?.get?.('Retry-After'));
  const r = Math.min(Math.max(Number(random()) || 0, 0), 1);
  if (Number.isFinite(after) && after > 0) return Math.round(Math.min(after * 1000 * (1 + 0.2 * r), capMs));
  return Math.round(Math.min(BASE_MS * 2 ** attempt * (0.7 + 0.6 * r), capMs));
}

/**
 * send() -> Response-like { status, headers }. opts: { method, path } decide whether a retry is allowed (a POST
 * that is not a read is sent once); wait, maxRetries, capMs, random for tests and the validator's policy.
 */
export async function withRetry(send, { wait = sleep, maxRetries = MAX_RETRIES, capMs = CAP_MS, method = 'GET', path = '', random = Math.random } = {}) {
  const retries = isIdempotent(method, path) ? maxRetries : 0;
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (!RETRYABLE.has(res.status) || attempt >= retries) return res;
    await wait(retryDelay(res, attempt, capMs, random));
  }
}
