import { describe, expect, it, vi } from 'vitest';
import { PHAROS_ATLANTIC } from '../src/constants.js';
import { SponsorGuardBlockedError, withSponsorGuard } from '../src/guard.js';
import { FlightCheckRpcClient, toRpcHex } from '../src/rpc.js';
import type { Address, GuardVerdict, Hex, PaymentContext } from '../src/types.js';

const ACCOUNT_A: Address = '0x18cc29f64a14fa0f04fe29c626259eb57317b6c7';
const SPONSOR: Address = PHAROS_ATLANTIC.contracts.targetedSponsor;
const REFERENCE_APP: Address = PHAROS_ATLANTIC.contracts.defaultReferenceApp;

const MINT_5_DATA: Hex =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000005';
const MINT_0_DATA: Hex =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000000';
const BOOL_TRUE: Hex =
  '0x0000000000000000000000000000000000000000000000000000000000000001';

function makeContext(data: Hex): PaymentContext {
  return {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    sender: ACCOUNT_A,
    nonce: 1n,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    maxPriorityFeePerGas: 0n,
    calls: [{ to: REFERENCE_APP, value: 0n, data }],
    payerData: '0x',
  };
}

function createMockRpc(targetReverts: boolean): FlightCheckRpcClient {
  return new FlightCheckRpcClient({
    rpcUrl: 'https://mock-rpc.local',
    maxRetries: 0,
    fetchFn: async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
        params: unknown[];
      };

      const respond = (result: unknown) =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });

      if (payload.method === 'eth_getTransactionCount') {
        return respond(toRpcHex(1n));
      }
      if (payload.method === 'eth_getBalance') {
        return respond(toRpcHex(100_000_000_000_000_000n));
      }
      if (payload.method === 'eth_estimateGas') {
        if (targetReverts) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: payload.id,
              error: { code: -32000, message: 'execution reverted: MintAmountZero()' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return respond(toRpcHex(65_000n));
      }
      if (payload.method === 'eth_call') {
        const txObj = payload.params[0] as { to?: string };
        if (txObj.to?.toLowerCase() === SPONSOR.toLowerCase()) {
          return respond(BOOL_TRUE);
        }
        if (targetReverts) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: payload.id,
              error: { code: -32000, message: 'execution reverted: MintAmountZero()' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return respond('0x');
      }
      throw new Error(`Unexpected method ${payload.method}`);
    },
  });
}

describe('withSponsorGuard 3-line preflight wrapper', () => {
  it('blocks broadcast (0 calls) and throws SponsorGuardBlockedError in enforce mode on mint(0)', async () => {
    const sendSponsoredTransaction = vi.fn(async () => ({
      hash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Hex,
    }));
    const onVerdict = vi.fn<(v: GuardVerdict) => void>();

    const guarded = withSponsorGuard(
      {
        sendSponsoredTransaction,
        label: 'test-client',
      },
      {
        rpc: createMockRpc(true),
        sponsor: SPONSOR,
        mode: 'enforce',
        onVerdict,
      },
    );

    let caught: unknown;
    try {
      await guarded.sendSponsoredTransaction(makeContext(MINT_0_DATA));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SponsorGuardBlockedError);
    const blocked = caught as SponsorGuardBlockedError;
    expect(blocked.verdict.verdict).toBe('BLOCK');
    expect(blocked.verdict.estimatedQuotaRisk).toBe('SPONSOR_REVERT_DRAIN');
    expect(sendSponsoredTransaction).toHaveBeenCalledTimes(0);
    expect(onVerdict).toHaveBeenCalledTimes(1);
    expect(onVerdict).toHaveBeenCalledWith(blocked.verdict);
    expect(guarded.getLastVerdict()).toEqual(blocked.verdict);
    expect(guarded.label).toBe('test-client');
  });

  it('forwards valid mint(5) broadcast (1 call) in enforce mode', async () => {
    const expectedHash =
      '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Hex;
    const sendSponsoredTransaction = vi.fn(async () => ({ hash: expectedHash }));
    const onVerdict = vi.fn<(v: GuardVerdict) => void>();

    const guarded = withSponsorGuard(
      { sendSponsoredTransaction },
      {
        rpc: createMockRpc(false),
        sponsor: SPONSOR,
        onVerdict,
      },
    );

    const ctx = makeContext(MINT_5_DATA);
    const result = await guarded.sendSponsoredTransaction(ctx);

    expect(result).toEqual({ hash: expectedHash });
    expect(sendSponsoredTransaction).toHaveBeenCalledTimes(1);
    expect(sendSponsoredTransaction).toHaveBeenCalledWith(ctx);
    expect(onVerdict).toHaveBeenCalledTimes(1);
    expect(guarded.getLastVerdict()?.verdict).toBe('ALLOW');
  });

  it('runs preflight, invokes onVerdict, and forwards mint(0) broadcast in bypass mode', async () => {
    const expectedHash =
      '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' as Hex;
    const sendSponsoredTransaction = vi.fn(async () => ({ hash: expectedHash }));
    const onVerdict = vi.fn<(v: GuardVerdict) => void>();

    const guarded = withSponsorGuard(
      { sendSponsoredTransaction },
      {
        rpc: createMockRpc(true),
        sponsor: SPONSOR,
        mode: 'bypass',
        onVerdict,
      },
    );

    const ctx = makeContext(MINT_0_DATA);
    const result = await guarded.sendSponsoredTransaction(ctx);

    expect(result).toEqual({ hash: expectedHash });
    expect(sendSponsoredTransaction).toHaveBeenCalledTimes(1);
    expect(onVerdict).toHaveBeenCalledTimes(1);
    const verdict = onVerdict.mock.calls[0]?.[0];
    expect(verdict?.verdict).toBe('BLOCK');
    expect(verdict?.estimatedQuotaRisk).toBe('SPONSOR_REVERT_DRAIN');
    expect(guarded.getLastVerdict()).toEqual(verdict);
  });
});
