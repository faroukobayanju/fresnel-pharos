import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, toFunctionSelector } from 'viem';
import { CHALLENGE_SPONSOR_ABI, SPONSOR_REGISTRY_ABI } from '../src/abi.js';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import { FlightCheckRpcClient } from '../src/rpc.js';
import type { Address, Hex } from '../src/types.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errorResponse(status: number, body = 'rate limited'): Response {
  return new Response(body, { status });
}

describe('FlightCheckRpcClient', () => {
  const sampleAddress: Address = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
  const sampleTarget: Address = PHAROS_ATLANTIC.contracts.defaultReferenceApp;

  it('retries HTTP 429 twice and returns parsed JSON-RPC result on 200', async () => {
    let calls = 0;
    const delays: number[] = [];

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRetries: 3,
      baseDelayMs: 50,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
      fetchFn: async (_input, init) => {
        calls += 1;
        const payload = JSON.parse(String(init?.body)) as { id: number; method: string };
        if (calls <= 2) {
          return errorResponse(429, 'Too Many Requests');
        }
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x10' });
      },
    });

    const blockNumber = await client.getBlockNumber();
    expect(blockNumber).toBe(16n);
    expect(calls).toBe(3);
    expect(delays).toEqual([50, 100]);
  });

  it('retries transient 502/503/504 HTTP errors cleanly', async () => {
    const statuses = [502, 503, 504, 200];
    let index = 0;

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRetries: 3,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async (_input, init) => {
        const status = statuses[index++] ?? 200;
        const payload = JSON.parse(String(init?.body)) as { id: number };
        if (status !== 200) {
          return errorResponse(status, `HTTP ${status}`);
        }
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x2a' });
      },
    });

    const result = await client.request<Hex>('eth_blockNumber');
    expect(result).toBe('0x2a');
    expect(index).toBe(4);
  });

  it('throws an explicit PHAROS_RPC_URL error when HTTP 429 exceeds maxRetries', async () => {
    let calls = 0;

    const client = new FlightCheckRpcClient({
      rpcUrl: PHAROS_ATLANTIC.rpcUrl,
      maxRetries: 2,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async () => {
        calls += 1;
        return errorResponse(429, 'rate limit exceeded');
      },
    });

    await expect(client.getBlockNumber()).rejects.toThrow(/PHAROS_RPC_URL/);
    expect(calls).toBe(3);
  });

  it('enforces sliding-window rate pacing across requests', async () => {
    let now = 1_000;
    const sleeps: number[] = [];
    const callTimes: number[] = [];

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRequestsPerWindow: 2,
      windowMs: 1_000,
      nowFn: () => now,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      fetchFn: async (_input, init) => {
        callTimes.push(now);
        const payload = JSON.parse(String(init?.body)) as { id: number };
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x1' });
      },
    });

    await client.getBlockNumber();
    await client.getBlockNumber();
    await client.getBlockNumber();

    expect(sleeps).toEqual([1_000]);
    expect(callTimes).toEqual([1_000, 1_000, 2_000]);
  });

  it('handles call() success and JSON-RPC revert errors without throwing', async () => {
    let mode: 'ok' | 'revert' = 'ok';

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as { id: number };
        if (mode === 'ok') {
          return jsonResponse({
            jsonrpc: '2.0',
            id: payload.id,
            result: '0x0000000000000000000000000000000000000000000000000000000000000001',
          });
        }
        return jsonResponse({
          jsonrpc: '2.0',
          id: payload.id,
          error: {
            code: 3,
            message: 'execution reverted: sponsor denied',
            data: '0x08c379a0',
          },
        });
      },
    });

    const okResult = await client.call({
      from: sampleAddress,
      to: sampleTarget,
      data: '0x1e0cf379',
    });
    expect(okResult).toEqual({
      ok: true,
      returnData: '0x0000000000000000000000000000000000000000000000000000000000000001',
    });

    mode = 'revert';
    const revertResult = await client.call({
      from: sampleAddress,
      to: sampleTarget,
      data: '0x1e0cf379',
      value: 1n,
      gas: 100_000n,
    });
    expect(revertResult).toEqual({
      ok: false,
      error: 'execution reverted: sponsor denied',
      revertData: '0x08c379a0',
    });
  });

  it('handles estimateGas() success and JSON-RPC revert errors', async () => {
    let shouldFail = false;

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as { id: number };
        if (shouldFail) {
          return jsonResponse({
            jsonrpc: '2.0',
            id: payload.id,
            error: { code: -32000, message: 'gas required exceeds allowance' },
          });
        }
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x249f0' });
      },
    });

    expect(
      await client.estimateGas({
        from: sampleAddress,
        to: sampleTarget,
        data: '0x',
      }),
    ).toEqual({ ok: true, gas: 150_000n });

    shouldFail = true;
    expect(
      await client.estimateGas({
        from: sampleAddress,
        to: sampleTarget,
        data: '0x',
      }),
    ).toEqual({ ok: false, error: 'gas required exceeds allowance' });
  });

  it('checkActivation distinguishes unactivated vs nonce-activated vs balance-activated accounts', async () => {
    const accounts = new Map<string, { nonce: string; balance: string }>([
      [sampleAddress.toLowerCase(), { nonce: '0x0', balance: '0x0' }],
      ['0x0000000000000000000000000000000000000001', { nonce: '0x2', balance: '0x0' }],
      ['0x0000000000000000000000000000000000000002', { nonce: '0x0', balance: '0xde0b6b3a7640000' }],
    ]);

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: [string, string];
        };
        const acct = accounts.get(payload.params[0].toLowerCase()) ?? {
          nonce: '0x0',
          balance: '0x0',
        };
        const result =
          payload.method === 'eth_getTransactionCount' ? acct.nonce : acct.balance;
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result });
      },
    });

    const unactivated = await client.checkActivation(sampleAddress);
    expect(unactivated.isActivated).toBe(false);
    expect(unactivated.nonce).toBe(0n);
    expect(unactivated.balanceWei).toBe(0n);
    expect(unactivated.reason.toLowerCase()).toContain('activate');

    const nonceActivated = await client.checkActivation(
      '0x0000000000000000000000000000000000000001',
    );
    expect(nonceActivated.isActivated).toBe(true);
    expect(nonceActivated.nonce).toBe(2n);
    expect(nonceActivated.balanceWei).toBe(0n);

    const balanceActivated = await client.checkActivation(
      '0x0000000000000000000000000000000000000002',
    );
    expect(balanceActivated.isActivated).toBe(true);
    expect(balanceActivated.nonce).toBe(0n);
    expect(balanceActivated.balanceWei).toBe(1_000_000_000_000_000_000n);
  });

  it('getSponsorPoolSnapshot queries FaucetSponsor, TargetedSponsor, SponsorVault, and ChallengeSponsor (with SponsorRegistry lock)', async () => {
    const balances: Record<string, string> = {
      [PHAROS_ATLANTIC.contracts.faucetSponsor.toLowerCase()]: '0x1bc16d674ec80000', // 2 PROS
      [PHAROS_ATLANTIC.contracts.targetedSponsor.toLowerCase()]: '0x29a2241af62c0000', // 3 PROS
      [PHAROS_ATLANTIC.contracts.sponsorVault.toLowerCase()]: '0x0',
      [PHAROS_ATLANTIC.contracts.challengeSponsor.toLowerCase()]: '0xde0b6b3a7640000', // 1 PROS
    };
    const codes: Record<string, string> = {
      [PHAROS_ATLANTIC.contracts.faucetSponsor.toLowerCase()]: '0x60806040',
      [PHAROS_ATLANTIC.contracts.targetedSponsor.toLowerCase()]: '0x60806040',
      [PHAROS_ATLANTIC.contracts.sponsorVault.toLowerCase()]: '0x',
      [PHAROS_ATLANTIC.contracts.challengeSponsor.toLowerCase()]: '0x60806040',
    };

    const lockedSel = toFunctionSelector(SPONSOR_REGISTRY_ABI[0]);
    const maxGasPriceSel = toFunctionSelector(SPONSOR_REGISTRY_ABI[1]);
    const withdrawalSel = toFunctionSelector(SPONSOR_REGISTRY_ABI[2]);
    const pausedSel = toFunctionSelector(CHALLENGE_SPONSOR_ABI[2]);

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params?: unknown[];
        };
        if (payload.method === 'eth_blockNumber') {
          return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x64' });
        }
        if (payload.method === 'eth_call') {
          const txObj = payload.params?.[0] as { data?: string };
          const sel = txObj?.data?.slice(0, 10).toLowerCase();
          if (sel === lockedSel) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: payload.id,
              result: encodeAbiParameters([{ type: 'uint256' }], [410_000_000_000_000_000_000n]),
            });
          }
          if (sel === maxGasPriceSel) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: payload.id,
              result: encodeAbiParameters([{ type: 'uint256' }], [10_000_000_000n]),
            });
          }
          if (sel === withdrawalSel) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: payload.id,
              result: encodeAbiParameters(
                [{ type: 'uint256' }, { type: 'uint256' }],
                [0n, 0n],
              ),
            });
          }
          if (sel === pausedSel) {
            return jsonResponse({
              jsonrpc: '2.0',
              id: payload.id,
              result: encodeAbiParameters([{ type: 'bool' }], [false]),
            });
          }
        }
        const addr = String(payload.params?.[0] ?? '').toLowerCase();
        if (payload.method === 'eth_getBalance') {
          return jsonResponse({
            jsonrpc: '2.0',
            id: payload.id,
            result: balances[addr] ?? '0x0',
          });
        }
        if (payload.method === 'eth_getCode') {
          return jsonResponse({
            jsonrpc: '2.0',
            id: payload.id,
            result: codes[addr] ?? '0x',
          });
        }
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: null });
      },
    });

    const snapshot = await client.getSponsorPoolSnapshot();
    expect(snapshot.blockNumber).toBe(100n);
    expect(snapshot.rpcUrl).toBe('https://mock-rpc.local');
    expect(snapshot.faucetSponsor).toEqual({
      address: PHAROS_ATLANTIC.contracts.faucetSponsor,
      balanceWei: 2_000_000_000_000_000_000n,
      hasCode: true,
    });
    expect(snapshot.targetedSponsor).toEqual({
      address: PHAROS_ATLANTIC.contracts.targetedSponsor,
      balanceWei: 3_000_000_000_000_000_000n,
      hasCode: true,
    });
    expect(snapshot.sponsorVault).toEqual({
      address: PHAROS_ATLANTIC.contracts.sponsorVault,
      balanceWei: 0n,
      hasCode: false,
    });
    expect(snapshot.challengeSponsor).toEqual({
      address: PHAROS_ATLANTIC.contracts.challengeSponsor,
      balanceWei: 1_000_000_000_000_000_000n,
      hasCode: true,
      lockedBalanceWei: 410_000_000_000_000_000_000n,
      maxGasPriceWei: 10_000_000_000n,
      pendingWithdrawalAmountWei: 0n,
      paused: false,
    });
  });

  it('supports getBalance with numeric blockTag and transaction lookup helpers', async () => {
    const recordedMethods: Array<{ method: string; params: unknown[] }> = [];

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: unknown[];
        };
        recordedMethods.push({ method: payload.method, params: payload.params });
        if (payload.method === 'eth_getBalance') {
          return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x5' });
        }
        if (payload.method === 'eth_getTransactionByHash') {
          return jsonResponse({
            jsonrpc: '2.0',
            id: payload.id,
            result: { hash: payload.params[0], type: '0x53' },
          });
        }
        if (payload.method === 'eth_getTransactionReceipt') {
          return jsonResponse({
            jsonrpc: '2.0',
            id: payload.id,
            result: { transactionHash: payload.params[0], status: '0x1' },
          });
        }
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: null });
      },
    });

    const bal = await client.getBalance(sampleAddress, 15n);
    expect(bal).toBe(5n);
    expect(recordedMethods[0]).toEqual({
      method: 'eth_getBalance',
      params: [sampleAddress, '0xf'],
    });

    const txHash: Hex =
      '0x9c0a32a100000000000000000000000000000000000000000000000000000000';
    expect(await client.getTransactionByHash(txHash)).toEqual({
      hash: txHash,
      type: '0x53',
    });
    expect(await client.getTransactionReceipt(txHash)).toEqual({
      transactionHash: txHash,
      status: '0x1',
    });
  });

  it('serializes concurrent requests through the sliding-window pacer and fails fast on 400', async () => {
    let now = 5_000;
    const sleeps: number[] = [];

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRequestsPerWindow: 2,
      windowMs: 500,
      nowFn: () => now,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      fetchFn: async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as { id: number };
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x1' });
      },
    });

    await Promise.all([
      client.getBlockNumber(),
      client.getBlockNumber(),
      client.getBlockNumber(),
      client.getBlockNumber(),
    ]);
    expect(sleeps).toEqual([500]);

    let badCalls = 0;
    const badClient = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRetries: 3,
      fetchFn: async () => {
        badCalls += 1;
        return errorResponse(400, 'Bad Request');
      },
    });

    await expect(badClient.getBlockNumber()).rejects.toThrow(/HTTP 400/);
    expect(badCalls).toBe(1);
  });

  it('uses PHAROS_RPC_URL env var when rpcUrl option is omitted', () => {
    const previous = process.env.PHAROS_RPC_URL;
    try {
      process.env.PHAROS_RPC_URL = 'https://dedicated-zan.example/v1/key';
      const client = new FlightCheckRpcClient();
      expect(client.rpcUrl).toBe('https://dedicated-zan.example/v1/key');
    } finally {
      if (previous === undefined) {
        delete process.env.PHAROS_RPC_URL;
      } else {
        process.env.PHAROS_RPC_URL = previous;
      }
    }
  });

  it('retries transient fetch rejections with backoff and succeeds', async () => {
    let attempts = 0;
    const delays: number[] = [];

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRetries: 3,
      baseDelayMs: 25,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
      fetchFn: async (_input, init) => {
        attempts += 1;
        if (attempts <= 2) {
          throw new TypeError('socket hang up');
        }
        const payload = JSON.parse(String(init?.body)) as { id: number };
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x7' });
      },
    });

    expect(await client.getBlockNumber()).toBe(7n);
    expect(attempts).toBe(3);
    expect(delays).toEqual([25, 50]);
  });

  it('throws an explicit PHAROS_RPC_URL error when transient fetch rejections exceed maxRetries', async () => {
    let attempts = 0;

    const client = new FlightCheckRpcClient({
      rpcUrl: PHAROS_ATLANTIC.rpcUrl,
      maxRetries: 2,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async () => {
        attempts += 1;
        throw new Error('ECONNRESET');
      },
    });

    await expect(client.getBlockNumber()).rejects.toThrow(/PHAROS_RPC_URL/);
    expect(attempts).toBe(3);
  });

  it('aborts hung requests after requestTimeoutMs, retries, and throws PHAROS_RPC_URL on exhaustion', async () => {
    const signals: AbortSignal[] = [];
    let attempts = 0;

    const retryThenSuccess = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      requestTimeoutMs: 15,
      maxRetries: 2,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async (_input, init) => {
        attempts += 1;
        if (init?.signal) {
          signals.push(init.signal);
        }
        if (attempts === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        const payload = JSON.parse(String(init?.body)) as { id: number };
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x9' });
      },
    });

    expect(await retryThenSuccess.getBlockNumber()).toBe(9n);
    expect(attempts).toBe(2);
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    const alwaysTimeout = new FlightCheckRpcClient({
      rpcUrl: PHAROS_ATLANTIC.rpcUrl,
      requestTimeoutMs: 10,
      maxRetries: 1,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async () => new Promise<Response>(() => {}),
    });

    await expect(alwaysTimeout.getBlockNumber()).rejects.toThrow(/PHAROS_RPC_URL/);
  });

  it('retries non-JSON HTTP 200 responses and succeeds or throws PHAROS_RPC_URL on exhaustion', async () => {
    let attempts = 0;
    const delays: number[] = [];

    const retryClient = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      maxRetries: 2,
      baseDelayMs: 20,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
      fetchFn: async (_input, init) => {
        attempts += 1;
        if (attempts === 1) {
          return new Response('<html><body>502 Bad Gateway</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        }
        const payload = JSON.parse(String(init?.body)) as { id: number };
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x15' });
      },
    });

    expect(await retryClient.getBlockNumber()).toBe(21n);
    expect(attempts).toBe(2);
    expect(delays).toEqual([20]);

    let failAttempts = 0;
    const alwaysHtmlClient = new FlightCheckRpcClient({
      rpcUrl: PHAROS_ATLANTIC.rpcUrl,
      maxRetries: 1,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async () => {
        failAttempts += 1;
        return new Response('<html>Maintenance</html>', { status: 200 });
      },
    });

    await expect(alwaysHtmlClient.getBlockNumber()).rejects.toThrow(/PHAROS_RPC_URL/);
    expect(failAttempts).toBe(2);
  });

  it('enforces requestTimeoutMs across stalled HTTP 200 body reads and retries', async () => {
    let attempts = 0;

    const client = new FlightCheckRpcClient({
      rpcUrl: 'https://mock-rpc.local',
      requestTimeoutMs: 15,
      maxRetries: 1,
      baseDelayMs: 0,
      sleepFn: async () => {},
      fetchFn: async (_input, init) => {
        attempts += 1;
        if (attempts === 1) {
          return {
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: new Headers(),
            json: () => new Promise(() => {}),
          } as unknown as Response;
        }
        const payload = JSON.parse(String(init?.body)) as { id: number };
        return jsonResponse({ jsonrpc: '2.0', id: payload.id, result: '0x20' });
      },
    });

    expect(await client.getBlockNumber()).toBe(32n);
    expect(attempts).toBe(2);
  });
});
