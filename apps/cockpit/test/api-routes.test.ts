import { describe, expect, it, vi } from 'vitest';
import {
  FlightCheckRpcClient,
  PHAROS_ATLANTIC,
  toRpcHex,
  type Hex,
} from '@pharos-flightcheck/sdk';
import {
  MAX_CALLS_PER_CONTEXT,
  serializeJsonSafe,
  validateAddress,
  validatePreflightPayload,
  validateTxHash,
} from '@/lib/validation';
import {
  getSharedRpcClient,
  handleGetInspect,
  handleGetPool,
  handlePostPreflight,
} from '@/lib/handlers';
import { GET as inspectGet } from '@/app/api/inspect/route';
import { POST as preflightPost } from '@/app/api/preflight/route';
import nextConfig from '../next.config';
import {
  ATTACK_PRESETS,
  DEFAULT_POLICY_DRAFT,
  DEFAULT_UNACTIVATED_PROBE,
  VERIFIED_ATLANTIC_SAMPLES,
} from '@/data/verifiedRun';

const VALID_SENDER = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
const VALID_SPONSOR = PHAROS_ATLANTIC.contracts.targetedSponsor;
const VALID_TARGET = PHAROS_ATLANTIC.contracts.defaultReferenceApp;
const MINT_5_DATA =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000005';
const SAMPLE_TX_HASH =
  '0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b';

const padAddressTopic = (address: string): Hex =>
  `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;

const encodeTwoUint256 = (a: bigint, b: bigint): Hex =>
  `0x${a.toString(16).padStart(64, '0')}${b.toString(16).padStart(64, '0')}`;

function makeValidPreflightBody(overrides: Record<string, unknown> = {}) {
  return {
    sponsor: VALID_SPONSOR,
    ctx: {
      chainId: String(PHAROS_ATLANTIC.chainId),
      sender: VALID_SENDER,
      nonce: '1',
      gasLimit: '150000',
      maxFeePerGas: '10000000000',
      maxPriorityFeePerGas: '0',
      calls: [
        {
          to: VALID_TARGET,
          value: '0',
          data: MINT_5_DATA,
        },
      ],
      payerData: '0x',
    },
    ...overrides,
  };
}

describe('Cockpit input validation & BigInt-safe serialization', () => {
  it('validates strict 66-char tx hashes and 42-char addresses', () => {
    expect(validateTxHash(SAMPLE_TX_HASH)).toEqual({
      ok: true,
      value: SAMPLE_TX_HASH,
    });
    expect(validateTxHash('not-a-hash').ok).toBe(false);
    expect(validateTxHash(`0x${'a'.repeat(63)}`).ok).toBe(false);

    expect(validateAddress(VALID_SENDER)).toEqual({
      ok: true,
      value: VALID_SENDER,
    });
    expect(validateAddress('0x1234').ok).toBe(false);
  });

  it('serializeJsonSafe recursively converts nested bigints to decimal strings', () => {
    const input = {
      blockNumber: 123456n,
      nested: {
        feeWei: 97262000000000n,
        nullable: null,
        flag: true,
      },
      items: [1n, { value: 0n, label: 'mint(5)' }],
    };

    const safe = serializeJsonSafe(input);
    expect(() => JSON.stringify(safe)).not.toThrow();
    expect(safe).toEqual({
      blockNumber: '123456',
      nested: {
        feeWei: '97262000000000',
        nullable: null,
        flag: true,
      },
      items: ['1', { value: '0', label: 'mint(5)' }],
    });
  });

  it('rejects oversized preflight payloads (> 64 KB) and invalid fields', () => {
    const hugeData = `0x${'ab'.repeat(35_000)}`;
    const oversized = makeValidPreflightBody({
      ctx: {
        ...makeValidPreflightBody().ctx,
        payerData: hugeData,
      },
    });
    expect(validatePreflightPayload(oversized).ok).toBe(false);

    const badPolicy = makeValidPreflightBody({
      policy: { allowedTargets: ['not-an-address'] },
    });
    expect(validatePreflightPayload(badPolicy).ok).toBe(false);

    // Rejects > MAX_CALLS_PER_CONTEXT (8)
    expect(MAX_CALLS_PER_CONTEXT).toBe(8);
    const tooManyCalls = makeValidPreflightBody({
      ctx: {
        ...makeValidPreflightBody().ctx,
        calls: Array.from({ length: 9 }, () => ({
          to: VALID_TARGET,
          value: '0',
          data: MINT_5_DATA,
        })),
      },
    });
    expect(validatePreflightPayload(tooManyCalls).ok).toBe(false);
  });

  it('serializeJsonSafe drops __proto__, constructor, and prototype keys without prototype pollution', () => {
    const parsed = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"safe":42}',
    ) as Record<string, unknown>;
    const safe = serializeJsonSafe(parsed) as Record<string, unknown>;

    expect(Object.prototype.hasOwnProperty.call(safe, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(safe, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(safe, 'prototype')).toBe(false);
    expect(Object.getPrototypeOf(safe)).toBe(Object.prototype);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(safe).toEqual({ safe: 42 });

    // Oversized __proto__ payload is still rejected by validatePreflightPayload byte budget
    const hugeProtoPayload = JSON.parse(
      `{"__proto__":{"junk":"${'x'.repeat(70_000)}"}, "sponsor":"${VALID_SPONSOR}", "ctx":${JSON.stringify(makeValidPreflightBody().ctx)}}`,
    );
    expect(validatePreflightPayload(hugeProtoPayload).ok).toBe(false);
  });
});

describe('Cockpit API route validation (no RPC calls on invalid input)', () => {
  it('GET /api/inspect?txHash=not-a-hash returns HTTP 400 without touching RPC', async () => {
    const rpcSpy = vi.fn(() => {
      throw new Error('RPC should not be called for invalid txHash');
    });

    const res = await handleGetInspect(
      new Request('http://localhost:3000/api/inspect?txHash=not-a-hash'),
      { createRpcClient: rpcSpy },
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toMatch(/Invalid transaction hash/i);
    expect(rpcSpy).not.toHaveBeenCalled();

    const routeRes = await inspectGet(
      new Request('http://localhost:3000/api/inspect?txHash=not-a-hash'),
    );
    expect(routeRes.status).toBe(400);
    const routeJson = (await routeRes.json()) as { error: string };
    expect(routeJson.error).toMatch(/Invalid transaction hash/i);
  });

  it('POST /api/preflight rejects malformed address, negative gasLimit, or missing calls with HTTP 400', async () => {
    const rpcSpy = vi.fn(() => {
      throw new Error('RPC should not be called for invalid payload');
    });

    const badAddressReq = new Request('http://localhost:3000/api/preflight', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(makeValidPreflightBody({ sponsor: '0xbad' })),
    });
    const badAddressRes = await handlePostPreflight(badAddressReq, {
      createRpcClient: rpcSpy,
    });
    expect(badAddressRes.status).toBe(400);

    const negativeGasReq = new Request('http://localhost:3000/api/preflight', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...makeValidPreflightBody(),
        ctx: { ...makeValidPreflightBody().ctx, gasLimit: '-5' },
      }),
    });
    const negativeGasRes = await preflightPost(negativeGasReq);
    expect(negativeGasRes.status).toBe(400);

    const missingCallsReq = new Request('http://localhost:3000/api/preflight', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sponsor: VALID_SPONSOR,
        ctx: {
          chainId: '688689',
          sender: VALID_SENDER,
          nonce: '1',
          gasLimit: '150000',
          maxFeePerGas: '10000000000',
          maxPriorityFeePerGas: '0',
          payerData: '0x',
        },
      }),
    });
    const missingCallsRes = await preflightPost(missingCallsReq);
    expect(missingCallsRes.status).toBe(400);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('POST /api/preflight rejects chunked body > 64 KB without Content-Length with HTTP 413 and zero RPC calls', async () => {
    const rpcSpy = vi.fn(() => {
      throw new Error('RPC should not be called for > 64 KB stream');
    });

    let chunksPulled = 0;
    const chunk = new Uint8Array(8192).fill(0x61); // 8 KB
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled > 20) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });

    const req = new Request('http://localhost:3000/api/preflight', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });

    const res = await handlePostPreflight(req, { createRpcClient: rpcSpy });
    expect(res.status).toBe(413);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(chunksPulled).toBeLessThan(20);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('caches a module-level singleton FlightCheckRpcClient per resolved RPC URL', () => {
    const a1 = getSharedRpcClient({ PHAROS_RPC_URL: 'https://rpc-a.example' });
    const a2 = getSharedRpcClient({ PHAROS_RPC_URL: 'https://rpc-a.example' });
    const b1 = getSharedRpcClient({ PHAROS_RPC_URL: 'https://rpc-b.example' });

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
  });

  it('POST /api/preflight rejects uint64 and uint256 overflows with HTTP 400 and zero RPC calls', async () => {
    const rpcSpy = vi.fn(() => {
      throw new Error('RPC should not be called for integer overflow');
    });

    const maxUint64 = (1n << 64n) - 1n;
    const overflowUint64 = (1n << 64n).toString(); // 18446744073709551616
    const overflowUint256 = (1n << 256n).toString();

    const baseCtx = makeValidPreflightBody().ctx;

    // Boundary check: exact uint64 max passes validation
    expect(
      validatePreflightPayload({
        ...makeValidPreflightBody(),
        ctx: {
          ...baseCtx,
          nonce: maxUint64.toString(),
          gasLimit: maxUint64.toString(),
        },
      }).ok,
    ).toBe(true);

    const overflowCases = [
      { ...makeValidPreflightBody(), ctx: { ...baseCtx, nonce: overflowUint64 } },
      { ...makeValidPreflightBody(), ctx: { ...baseCtx, gasLimit: overflowUint64 } },
      { ...makeValidPreflightBody(), ctx: { ...baseCtx, maxFeePerGas: overflowUint256 } },
      { ...makeValidPreflightBody(), ctx: { ...baseCtx, maxPriorityFeePerGas: overflowUint256 } },
      { ...makeValidPreflightBody(), ctx: { ...baseCtx, chainId: overflowUint256 } },
      {
        ...makeValidPreflightBody(),
        ctx: {
          ...baseCtx,
          calls: [{ ...baseCtx.calls[0], value: overflowUint256 }],
        },
      },
      {
        ...makeValidPreflightBody(),
        policy: { maxGasLimit: overflowUint256 },
      },
    ];

    for (const payload of overflowCases) {
      const req = new Request('http://localhost:3000/api/preflight', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const res = await handlePostPreflight(req, { createRpcClient: rpcSpy });
      expect(res.status).toBe(400);
      const json = (await res.json()) as { error: string };
      expect(json.error).toMatch(/exceeds maximum/i);
    }

    expect(rpcSpy).not.toHaveBeenCalled();
  });
});

describe('Cockpit API route handlers with mocked RPC (BigInt serialization & zero key exposure)', () => {
  it('GET /api/pool serializes SponsorPoolSnapshot bigints cleanly', async () => {
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        id: number;
        method: string;
      };
      let result: unknown = '0x0';
      if (body.method === 'eth_blockNumber') {
        result = toRpcHex(4_200_000n);
      } else if (body.method === 'eth_getBalance') {
        result = toRpcHex(10_000_000_000_000_000_000n);
      } else if (body.method === 'eth_getCode') {
        result = '0x60806040';
      }
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: body.id, result }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await handleGetPool({
      createRpcClient: () =>
        new FlightCheckRpcClient({
          rpcUrl: 'https://mock-atlantic.local',
          fetchFn: mockFetch,
          maxRetries: 0,
          baseDelayMs: 0,
        }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const body = (await res.json()) as {
      blockNumber: string;
      sponsorVault: { balanceWei: string; hasCode: boolean };
    };
    expect(body.blockNumber).toBe('4200000');
    expect(body.sponsorVault.balanceWei).toBe('10000000000000000000');
    expect(body.sponsorVault.hasCode).toBe(true);
  });

  it('GET /api/inspect returns BigInt-safe FeeAttributionReport JSON', async () => {
    const gasUsed = 97_262n;
    const gasPrice = 1_000_000_000n;
    const totalFee = gasUsed * gasPrice;

    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        id: number;
        method: string;
        params: unknown[];
      };
      let result: unknown = null;
      if (body.method === 'eth_getTransactionByHash') {
        result = {
          hash: SAMPLE_TX_HASH,
          type: '0x53',
          from: VALID_SENDER,
          to: VALID_TARGET,
          value: '0x0',
          gasPrice: toRpcHex(gasPrice),
          input: MINT_5_DATA,
        };
      } else if (body.method === 'eth_getTransactionReceipt') {
        result = {
          transactionHash: SAMPLE_TX_HASH,
          type: '0x53',
          status: '0x1',
          blockNumber: toRpcHex(1_234_567n),
          transactionIndex: '0x2',
          from: VALID_SENDER,
          to: VALID_TARGET,
          gasUsed: toRpcHex(gasUsed),
          effectiveGasPrice: toRpcHex(gasPrice),
          logs: [
            {
              address: VALID_SPONSOR,
              topics: [
                PHAROS_ATLANTIC.targetedSponsorLogTopic0,
                padAddressTopic(VALID_SENDER),
                padAddressTopic(VALID_TARGET),
              ] as Hex[],
              data: encodeTwoUint256(1n, 150_000n),
            },
          ],
        };
      } else if (body.method === 'eth_getBalance') {
        const addr = String(body.params[0]).toLowerCase();
        const tag = String(body.params[1]).toLowerCase();
        if (addr === VALID_SENDER.toLowerCase()) {
          result = toRpcHex(1n);
        } else {
          const base = 1_000_000_000_000_000n;
          result = toRpcHex(
            tag === toRpcHex(1_234_566n).toLowerCase() ? base : base - totalFee,
          );
        }
      }
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: body.id, result }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await handleGetInspect(
      new Request(`http://localhost:3000/api/inspect?txHash=${SAMPLE_TX_HASH}`),
      {
        createRpcClient: () =>
          new FlightCheckRpcClient({
            rpcUrl: 'https://mock-atlantic.local',
            fetchFn: mockFetch,
            maxRetries: 0,
            baseDelayMs: 0,
          }),
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const json = (await res.json()) as {
      blockNumber: string;
      totalFeeWei: string;
      feePayerClass: string;
    };
    expect(json.blockNumber).toBe('1234567');
    expect(json.totalFeeWei).toBe(totalFee.toString());
    expect(json.feePayerClass).toBe('SPONSOR_PAID_SUCCESS');
  });

  it('POST /api/preflight returns GuardVerdict JSON with zero private key exposure', async () => {
    const fakeSecret =
      '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
    const prevSecret = process.env.ACCOUNT_A_PRIVATE_KEY;
    process.env.ACCOUNT_A_PRIVATE_KEY = fakeSecret;

    try {
      const mockFetch: typeof fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          id: number;
          method: string;
        };
        let result: unknown = '0x1';
        if (body.method === 'eth_getTransactionCount') {
          result = '0x1';
        } else if (body.method === 'eth_getBalance') {
          result = '0x1';
        } else if (body.method === 'eth_estimateGas') {
          result = toRpcHex(97_262n);
        } else if (body.method === 'eth_call') {
          result =
            '0x0000000000000000000000000000000000000000000000000000000000000001';
        }
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      };

      const res = await handlePostPreflight(
        new Request('http://localhost:3000/api/preflight', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(makeValidPreflightBody()),
        }),
        {
          createRpcClient: () =>
            new FlightCheckRpcClient({
              rpcUrl: 'https://mock-atlantic.local',
              fetchFn: mockFetch,
              maxRetries: 0,
              baseDelayMs: 0,
            }),
        },
      );

      expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      const rawText = await res.text();
      expect(rawText.toLowerCase()).not.toContain(fakeSecret.toLowerCase());
      const verdict = JSON.parse(rawText) as {
        verdict: string;
        safeToBroadcast: boolean;
        estimatedGas: string;
      };
      expect(verdict.verdict).toBe('ALLOW');
      expect(verdict.safeToBroadcast).toBe(true);
      expect(verdict.estimatedGas).toBe('97262');
    } finally {
      if (prevSecret === undefined) {
        delete process.env.ACCOUNT_A_PRIVATE_KEY;
      } else {
        process.env.ACCOUNT_A_PRIVATE_KEY = prevSecret;
      }
    }
  });

  it('redacts mixed-case env secrets echoed in lowercase by RPC errors instead of throwing', async () => {
    const mixedCaseSecret =
      '0xDeAdBeEfCaFeBaBe0123456789AbCdEfDeAdBeEfCaFeBaBe0123456789AbCdEf';
    const leakedLower = mixedCaseSecret.toLowerCase();
    const env = { ACCOUNT_A_PRIVATE_KEY: mixedCaseSecret };

    const failingFetch: typeof fetch = async () => {
      throw new Error(`RPC node rejected request with key=${leakedLower} and bare=${leakedLower.slice(2)}`);
    };

    const res = await handlePostPreflight(
      new Request('http://localhost:3000/api/preflight', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(makeValidPreflightBody()),
      }),
      {
        env,
        createRpcClient: () =>
          new FlightCheckRpcClient({
            rpcUrl: 'https://mock-atlantic.local',
            fetchFn: failingFetch,
            maxRetries: 0,
            baseDelayMs: 0,
          }),
      },
    );

    expect(res.status).toBe(502);
    const bodyText = await res.text();
    expect(bodyText.toLowerCase()).not.toContain(leakedLower.slice(2));
    const json = JSON.parse(bodyText) as { error: string };
    expect(json.error).toContain('[REDACTED]');
  });
});

describe('Verified Atlantic dataset & Attack Presets', () => {
  it('includes the 4 real verified Atlantic tx hashes (including cohort_141 proofs) and 5 validatable presets', () => {
    expect(VERIFIED_ATLANTIC_SAMPLES.map((s) => s.txHash)).toEqual([
      '0xf275534629fd54f8ef24cbd5d417ef56d9d5e4b54f8e9eb8465a100a114f826e',
      '0x7007fd7982794f51f141176eb64dc48224d85200c398506b695acb7b307bb25e',
      '0x4e17d5bfa4644bb2d3168b43c260d0a8ace8b6301002af144e25e13d815b359b',
      '0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93',
    ]);
    expect(VERIFIED_ATLANTIC_SAMPLES[0]?.label).toContain('Account B Control');
    expect(VERIFIED_ATLANTIC_SAMPLES[1]?.label).toContain('Account A App-Revert');
    expect(VERIFIED_ATLANTIC_SAMPLES[2]?.label).toContain('ForestSwap drip()');
    expect(DEFAULT_UNACTIVATED_PROBE).toBe(
      '0xc0de00000000000000000000000000000000c0de',
    );
    const spoofPreset = ATTACK_PRESETS.find((p) => p.id === 'payer-data-spoof');
    expect(spoofPreset?.ctx.payerData).toBe(
      '0x000000000000000000000000c98b4208a8f347c119dafcb423267e504d90abe4',
    );

    expect(DEFAULT_POLICY_DRAFT.maxGasLimit).toBe('300000');
    expect(ATTACK_PRESETS).toHaveLength(5);
    expect(ATTACK_PRESETS[0]?.name).toBe('Valid run(1)');
    expect(ATTACK_PRESETS[0]?.sponsor).toBe(PHAROS_ATLANTIC.contracts.challengeSponsor);
    expect(ATTACK_PRESETS[0]?.ctx.calls[0]?.to).toBe(
      PHAROS_ATLANTIC.contracts.referenceApp,
    );
    expect(ATTACK_PRESETS[0]?.ctx.calls[0]?.data.slice(0, 10)).toBe(
      PHAROS_ATLANTIC.referenceAppRunSelector,
    );
    for (const preset of ATTACK_PRESETS) {
      const validated = validatePreflightPayload({
        sponsor: preset.sponsor,
        ctx: serializeJsonSafe(preset.ctx),
        ...(preset.policy ? { policy: serializeJsonSafe(preset.policy) } : {}),
      });
      expect(validated.ok).toBe(true);
    }
  });

  it('configures baseline HTTP security headers in next.config.ts', async () => {
    const rules = await nextConfig.headers?.();
    expect(rules).toBeDefined();
    const headerMap = new Map(
      (rules?.[0]?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]),
    );
    expect(headerMap.get('x-content-type-options')).toBe('nosniff');
    expect(headerMap.get('x-frame-options')).toBe('DENY');
    expect(headerMap.get('referrer-policy')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(headerMap.get('permissions-policy')).toContain('camera=()');
    expect(headerMap.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    );
  });
});
