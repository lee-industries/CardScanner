import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { getSettings } from './settings';

/**
 * Fetches public https pages and images found during research, with guard rails: no private or loopback hosts
 * (checked on every redirect), a byte cap, and a timeout. Pages found on the web are never trusted further than that.
 */
export class FetchError extends Error {}

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function privateV4(ip: string) {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function privateIp(ip: string) {
  if (isIP(ip) === 4) return privateV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateV4(mapped[1]);
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6);
}

async function assertPublic(url: URL) {
  if (url.protocol !== 'https:') throw new FetchError('Only https links are allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) || host === 'localhost' || /\.(local|internal|localhost)$/i.test(host)) throw new FetchError('That host is not allowed.');
  const addresses = await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length || addresses.some(a => privateIp(a.address))) throw new FetchError('That host is not allowed.');
}

export async function safeFetch(raw: string, { maxBytes, timeoutMs, accept }: { maxBytes: number; timeoutMs: number; accept: string }) {
  let url: URL;
  try { url = new URL(raw); } catch { throw new FetchError('Not a valid link.'); }
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const response = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': BROWSER_UA, Accept: accept } });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      url = new URL(response.headers.get('location')!, url);
      continue;
    }
    if (!response.ok || !response.body) throw new FetchError(`The site answered ${response.status}.`);
    if (Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new FetchError('That file is too large.');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel(); throw new FetchError('That file is too large.'); }
      chunks.push(value);
    }
    return { url: url.toString(), bytes: Buffer.concat(chunks) };
  }
  throw new FetchError('Too many redirects.');
}

export type FetchedPage = { url: string; html: string };

export async function fetchPage(url: string): Promise<FetchedPage | null> {
  try {
    const page = await safeFetch(url, { maxBytes: 3_000_000, timeoutMs: 9000, accept: 'text/html' });
    return { url: page.url, html: page.bytes.toString('utf8') };
  } catch {
    return null;
  }
}

export async function fetchJson(url: string): Promise<unknown> {
  const result = await safeFetch(url, { maxBytes: 2_000_000, timeoutMs: 8000, accept: 'application/json' });
  return JSON.parse(result.bytes.toString('utf8'));
}

// ---------- OpenAI ----------

export class AiError extends Error {}

export async function callOpenAi(path: 'chat/completions' | 'responses', payload: object, timeoutMs: number, what: string) {
  const key = getSettings().openaiKey;
  if (!key) throw new AiError('Add the OpenAI API key in Settings.');
  const response = await fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(payload),
  }).catch(error => {
    throw new AiError(error instanceof Error && error.name === 'TimeoutError' ? `${what} took too long. Please try again.` : 'Could not reach OpenAI. Check your internet connection.');
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AiError(response.status === 401 ? 'OpenAI rejected the API key. Check it in Settings.'
      : response.status === 429 ? 'OpenAI is rate-limiting requests or the account is out of credit. Try again shortly.'
      : `${what} failed (OpenAI error ${response.status}${body?.error?.message ? `: ${body.error.message}` : ''}).`);
  }
  return body;
}

/** Free check that the key works (lists models; no tokens used). */
export async function checkOpenAi(): Promise<void> {
  const key = getSettings().openaiKey;
  if (!key) throw new AiError('Add the OpenAI API key in Settings.');
  const response = await fetch('https://api.openai.com/v1/models?limit=1', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) })
    .catch(() => { throw new AiError('Could not reach OpenAI. Check your internet connection.'); });
  if (response.status === 401) throw new AiError('OpenAI rejected the API key.');
  if (!response.ok) throw new AiError(`OpenAI answered ${response.status}.`);
}
