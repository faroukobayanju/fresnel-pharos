import {
  FlightCheckRpcClient,
  PHAROS_ATLANTIC,
  analyzeFeeAttribution,
  assertNoSecrets,
  runPreflight,
} from '@pharos-flightcheck/sdk';
import {
  MAX_PREFLIGHT_PAYLOAD_BYTES,
  serializeJsonSafe,
  validatePreflightPayload,
  validateTxHash,
} from './validation';

export interface RouteDeps {
  createRpcClient?: () => FlightCheckRpcClient;
  env?: Record<string, string | undefined>;
}

const SECRET_ENV_KEY_RE =
  /(?:PRIVATE|SECRET|MNEMONIC|SEED|PASSPHRASE|SIGNER|WALLET_KEY)/i;

function collectSecretValues(
  env?: Record<string, string | undefined>,
): string[] {
  const source = env ?? process.env;
  const secrets = new Set<string>();
  for (const [key, raw] of Object.entries(source)) {
    if (!SECRET_ENV_KEY_RE.test(key) || !raw) {
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.length < 16) {
      continue;
    }
    secrets.add(trimmed);
    if (/^0x[0-9a-fA-F]{32,}$/.test(trimmed)) {
      secrets.add(trimmed.slice(2));
    }
  }
  return Array.from(secrets).sort((a, b) => b.length - a.length);
}

function assertSafeJsonPayload(
  payloadText: string,
  env?: Record<string, string | undefined>,
): void {
  assertNoSecrets(payloadText);
  const lower = payloadText.toLowerCase();
  for (const secret of collectSecretValues(env)) {
    if (lower.includes(secret.toLowerCase())) {
      throw new Error('Blocked response containing sensitive environment material.');
    }
  }
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeErrorMessage(
  error: unknown,
  fallback: string,
  env?: Record<string, string | undefined>,
): string {
  let msg = error instanceof Error && error.message ? error.message : fallback;
  for (const secret of collectSecretValues(env)) {
    msg = msg.replace(new RegExp(escapeRegExp(secret), 'gi'), '[REDACTED]');
  }
  return msg;
}

function jsonResponse(
  data: unknown,
  status = 200,
  env?: Record<string, string | undefined>,
): Response {
  const body = JSON.stringify(serializeJsonSafe(data));
  assertSafeJsonPayload(body, env);
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

const rpcClientCache = new Map<string, FlightCheckRpcClient>();

function resolveRpcUrl(env?: Record<string, string | undefined>): string {
  const fromDeps = env?.PHAROS_RPC_URL?.trim();
  if (fromDeps) {
    return fromDeps;
  }
  const fromProcess = process.env.PHAROS_RPC_URL?.trim();
  if (fromProcess) {
    return fromProcess;
  }
  return PHAROS_ATLANTIC.rpcUrl;
}

export function getSharedRpcClient(
  env?: Record<string, string | undefined>,
): FlightCheckRpcClient {
  const rpcUrl = resolveRpcUrl(env);
  let client = rpcClientCache.get(rpcUrl);
  if (!client) {
    client = new FlightCheckRpcClient({ rpcUrl });
    rpcClientCache.set(rpcUrl, client);
  }
  return client;
}

function getRpcClient(deps?: RouteDeps): FlightCheckRpcClient {
  return deps?.createRpcClient
    ? deps.createRpcClient()
    : getSharedRpcClient(deps?.env);
}

async function readRequestBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<
  { ok: true; text: string } | { ok: false; status: 400 | 413; error: string }
> {
  if (!request.body) {
    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return { ok: false, status: 400, error: 'Unable to read request body.' };
    }
    const byteLength = new TextEncoder().encode(rawBody).byteLength;
    if (byteLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `Invalid preflight payload: size (${byteLength} bytes) exceeds ${maxBytes} byte limit.`,
      };
    }
    return { ok: true, text: rawBody };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      const chunk =
        value instanceof Uint8Array
          ? value
          : new TextEncoder().encode(String(value));
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          status: 413,
          error: `Invalid preflight payload: size exceeds ${maxBytes} byte limit.`,
        };
      }
      chunks.push(chunk);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { ok: false, status: 400, error: 'Unable to read request body.' };
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
    return { ok: true, text };
  } catch {
    return { ok: false, status: 400, error: 'Invalid UTF-8 in request body.' };
  }
}

export async function handleGetPool(deps?: RouteDeps): Promise<Response> {
  try {
    const rpc = getRpcClient(deps);
    const snapshot = await rpc.getSponsorPoolSnapshot();
    return jsonResponse(snapshot, 200, deps?.env);
  } catch (error) {
    return jsonResponse(
      {
        error: sanitizeErrorMessage(
          error,
          'Failed to query Pharos Atlantic sponsor pool state.',
          deps?.env,
        ),
      },
      502,
      deps?.env,
    );
  }
}

export async function handleGetInspect(
  request: Request,
  deps?: RouteDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const rawTxHash = url.searchParams.get('txHash');
  const txHashCheck = validateTxHash(rawTxHash);

  if (!txHashCheck.ok) {
    return jsonResponse({ error: txHashCheck.error }, 400, deps?.env);
  }

  try {
    const rpc = getRpcClient(deps);
    const report = await analyzeFeeAttribution(rpc, txHashCheck.value, {
      knownSponsors: [
        PHAROS_ATLANTIC.contracts.challengeSponsor,
        PHAROS_ATLANTIC.contracts.sponsorRegistry,
        PHAROS_ATLANTIC.contracts.faucetSponsor,
        PHAROS_ATLANTIC.contracts.targetedSponsor,
      ],
    });
    return jsonResponse(report, 200, deps?.env);
  } catch (error) {
    const message = sanitizeErrorMessage(
      error,
      'Failed to inspect transaction on Pharos Atlantic RPC.',
      deps?.env,
    );
    const status = /was not found/i.test(message) ? 404 : 502;
    return jsonResponse({ error: message }, status, deps?.env);
  }
}

export async function handlePostPreflight(
  request: Request,
  deps?: RouteDeps,
): Promise<Response> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredBytes = Number(contentLengthHeader);
    if (
      Number.isFinite(declaredBytes) &&
      declaredBytes > MAX_PREFLIGHT_PAYLOAD_BYTES
    ) {
      return jsonResponse(
        {
          error: `Invalid preflight payload: Content-Length (${declaredBytes} bytes) exceeds ${MAX_PREFLIGHT_PAYLOAD_BYTES} byte limit.`,
        },
        413,
        deps?.env,
      );
    }
  }

  const bodyRes = await readRequestBodyWithLimit(
    request,
    MAX_PREFLIGHT_PAYLOAD_BYTES,
  );
  if (!bodyRes.ok) {
    return jsonResponse({ error: bodyRes.error }, bodyRes.status, deps?.env);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(bodyRes.text);
  } catch {
    return jsonResponse(
      { error: 'Invalid JSON request body.' },
      400,
      deps?.env,
    );
  }

  const validated = validatePreflightPayload(parsedBody);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, 400, deps?.env);
  }

  try {
    const rpc = getRpcClient(deps);
    const verdict = await runPreflight(
      rpc,
      validated.value.sponsor,
      validated.value.ctx,
      validated.value.policy,
    );
    return jsonResponse(verdict, 200, deps?.env);
  } catch (error) {
    return jsonResponse(
      {
        error: sanitizeErrorMessage(
          error,
          'Failed to simulate sponsored preflight against Pharos Atlantic RPC.',
          deps?.env,
        ),
      },
      502,
      deps?.env,
    );
  }
}
