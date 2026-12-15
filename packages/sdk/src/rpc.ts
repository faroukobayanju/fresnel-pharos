import { decodeFunctionResult, encodeFunctionData } from 'viem';
import { CHALLENGE_SPONSOR_ABI, SPONSOR_REGISTRY_ABI } from './abi.js';
import { PHAROS_ATLANTIC } from './constants.js';
import type { Address, Hex } from './types.js';

export interface RpcClientOptions {
  rpcUrl?: string;
  maxRequestsPerWindow?: number;
  windowMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  requestTimeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  fetchFn?: typeof fetch;
}

export interface ActivationStatus {
  address: Address;
  isActivated: boolean;
  nonce: bigint;
  balanceWei: bigint;
  reason: string;
}

export interface SponsorPoolAccountState {
  address: Address;
  balanceWei: bigint;
  hasCode: boolean;
}

export interface ChallengeSponsorPoolState extends SponsorPoolAccountState {
  lockedBalanceWei?: bigint;
  maxGasPriceWei?: bigint;
  pendingWithdrawalAmountWei?: bigint;
  paused?: boolean;
}

export interface SponsorPoolSnapshot {
  blockNumber: bigint;
  rpcUrl: string;
  faucetSponsor: SponsorPoolAccountState;
  targetedSponsor: SponsorPoolAccountState;
  sponsorVault: SponsorPoolAccountState;
  challengeSponsor: ChallengeSponsorPoolState;
}

interface JsonRpcErrorBody {
  code: number;
  message: string;
  data?: unknown;
}

interface JsonRpcResponse<T> {
  jsonrpc: string;
  id: number | string | null;
  result?: T;
  error?: JsonRpcErrorBody;
}

export class RpcResponseError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(message: string, code: number, data?: unknown) {
    super(message);
    this.name = 'RpcResponseError';
    this.code = code;
    this.data = data;
  }
}

const DEFAULT_MAX_REQUESTS_PER_WINDOW = 450;
const DEFAULT_WINDOW_MS = 300_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 250;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_MS = 30_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function toRpcHex(value: bigint): Hex {
  if (value < 0n) {
    throw new RangeError(`Expected non-negative bigint for RPC hex, got ${value}`);
  }
  return `0x${value.toString(16)}` as Hex;
}

export function hexToBigInt(hex: string | null | undefined): bigint {
  if (!hex || hex === '0x' || hex === '0x0') {
    return 0n;
  }
  return BigInt(hex);
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function extractRevertData(data: unknown): Hex | undefined {
  if (typeof data === 'string' && data.startsWith('0x')) {
    return data as Hex;
  }
  if (data && typeof data === 'object' && 'data' in data) {
    const inner = (data as { data?: unknown }).data;
    if (typeof inner === 'string' && inner.startsWith('0x')) {
      return inner as Hex;
    }
  }
  return undefined;
}

class NonRetryableHttpError extends Error {}

function readEnvRpcUrl(): string | undefined {
  const proc = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process;
  const value = proc?.env?.PHAROS_RPC_URL?.trim();
  return value ? value : undefined;
}

export class FlightCheckRpcClient {
  readonly rpcUrl: string;
  private readonly maxRequestsPerWindow: number;
  private readonly windowMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly fetchFn: typeof fetch;
  private readonly requestTimestamps: number[] = [];
  private paceChain: Promise<void> = Promise.resolve();
  private nextId = 1;

  constructor(options: RpcClientOptions = {}) {
    this.rpcUrl = options.rpcUrl ?? readEnvRpcUrl() ?? PHAROS_ATLANTIC.rpcUrl;
    this.maxRequestsPerWindow =
      options.maxRequestsPerWindow ?? DEFAULT_MAX_REQUESTS_PER_WINDOW;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.fetchFn = options.fetchFn ?? fetch;

    if (this.maxRequestsPerWindow < 1) {
      throw new RangeError('maxRequestsPerWindow must be >= 1');
    }
    if (this.windowMs < 1) {
      throw new RangeError('windowMs must be >= 1');
    }
    if (this.maxRetries < 0) {
      throw new RangeError('maxRetries must be >= 0');
    }
    if (this.requestTimeoutMs < 1) {
      throw new RangeError('requestTimeoutMs must be >= 1');
    }
  }

  private acquireSlot(): Promise<void> {
    const next = this.paceChain.then(
      () => this.waitForWindowSlot(),
      () => this.waitForWindowSlot(),
    );
    this.paceChain = next;
    return next;
  }

  private async waitForWindowSlot(): Promise<void> {
    while (true) {
      const now = this.nowFn();
      while (
        this.requestTimestamps.length > 0 &&
        this.requestTimestamps[0] <= now - this.windowMs
      ) {
        this.requestTimestamps.shift();
      }

      if (this.requestTimestamps.length < this.maxRequestsPerWindow) {
        this.requestTimestamps.push(now);
        return;
      }

      const waitMs = Math.max(1, this.requestTimestamps[0] + this.windowMs - now);
      await this.sleepFn(waitMs);
    }
  }

  private computeRetryDelay(attempt: number, response: Response): number {
    const expDelay = this.baseDelayMs * 2 ** attempt;
    if (this.baseDelayMs > 0 && response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) {
        const seconds = Number(retryAfter);
        if (Number.isFinite(seconds) && seconds > 0) {
          return Math.max(expDelay, Math.min(seconds * 1000, MAX_RETRY_AFTER_MS));
        }
      }
    }
    return expDelay;
  }

  private buildExhaustedError(method: string, reason: string): Error {
    return new Error(
      `RPC request "${method}" failed after ${
        this.maxRetries + 1
      } attempts (${reason}). Public Pharos Atlantic RPC caps requests at 500 per 5 minutes and may time out under load; set PHAROS_RPC_URL to a dedicated RPC endpoint (e.g., ZAN or Alchemy) and retry.`,
    );
  }

  async request<T>(method: string, params: unknown[] = []): Promise<T> {
    let lastFailure = 'unknown error';

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.acquireSlot();
      const id = this.nextId++;

      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          const timeoutError = new Error(
            `RPC request "${method}" timed out after ${this.requestTimeoutMs}ms`,
          );
          timeoutError.name = 'TimeoutError';
          controller.abort(timeoutError);
          reject(timeoutError);
        }, this.requestTimeoutMs);
      });
      timeoutPromise.catch(() => {});

      let payload: JsonRpcResponse<T> | undefined;
      let retryDelayMs: number | undefined;
      let retryReason: string | undefined;

      try {
        const fetchPromise = Promise.resolve().then(() =>
          this.fetchFn(this.rpcUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              jsonrpc: '2.0',
              id,
              method,
              params,
            }),
          }),
        );
        fetchPromise.catch(() => {});

        const response = await Promise.race([fetchPromise, timeoutPromise]);

        if (isRetryableHttpStatus(response.status)) {
          retryReason = `HTTP ${response.status}`;
          retryDelayMs = this.computeRetryDelay(attempt, response);
          await response.body?.cancel().catch(() => {});
        } else if (!response.ok) {
          throw new NonRetryableHttpError(
            `RPC request "${method}" failed with HTTP ${response.status} ${response.statusText}`,
          );
        } else {
          const jsonPromise = Promise.resolve().then(
            () => response.json() as Promise<JsonRpcResponse<T>>,
          );
          jsonPromise.catch(() => {});
          payload = await Promise.race([jsonPromise, timeoutPromise]);
        }
      } catch (error) {
        if (
          error instanceof NonRetryableHttpError ||
          error instanceof RpcResponseError
        ) {
          throw error;
        }
        retryReason = error instanceof Error ? error.message : String(error);
        retryDelayMs = this.baseDelayMs * 2 ** attempt;
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
      }

      if (retryReason !== undefined) {
        lastFailure = retryReason;
        if (attempt < this.maxRetries) {
          await this.sleepFn(retryDelayMs ?? this.baseDelayMs * 2 ** attempt);
          continue;
        }
        throw this.buildExhaustedError(method, lastFailure);
      }

      if (!payload || typeof payload !== 'object') {
        lastFailure = 'Invalid JSON-RPC response payload';
        if (attempt < this.maxRetries) {
          await this.sleepFn(this.baseDelayMs * 2 ** attempt);
          continue;
        }
        throw this.buildExhaustedError(method, lastFailure);
      }

      if (payload.error) {
        throw new RpcResponseError(
          payload.error.message,
          payload.error.code,
          payload.error.data,
        );
      }

      return payload.result as T;
    }

    throw this.buildExhaustedError(method, lastFailure);
  }

  async getBlockNumber(): Promise<bigint> {
    const result = await this.request<Hex>('eth_blockNumber');
    return hexToBigInt(result);
  }

  async getBalance(
    address: Address,
    blockTag: bigint | 'latest' = 'latest',
  ): Promise<bigint> {
    const tag = typeof blockTag === 'bigint' ? toRpcHex(blockTag) : blockTag;
    const result = await this.request<Hex>('eth_getBalance', [address, tag]);
    return hexToBigInt(result);
  }

  async getTransactionCount(address: Address): Promise<bigint> {
    const result = await this.request<Hex>('eth_getTransactionCount', [
      address,
      'latest',
    ]);
    return hexToBigInt(result);
  }

  async getCode(address: Address): Promise<Hex> {
    const result = await this.request<Hex>('eth_getCode', [address, 'latest']);
    return result ?? '0x';
  }

  async call(tx: {
    from?: Address;
    to: Address;
    data: Hex;
    value?: bigint;
    gas?: bigint;
  }): Promise<
    { ok: true; returnData: Hex } | { ok: false; error: string; revertData?: Hex }
  > {
    const txObject: Record<string, string> = {
      to: tx.to,
      data: tx.data,
    };
    if (tx.from !== undefined) {
      txObject.from = tx.from;
    }
    if (tx.value !== undefined) {
      txObject.value = toRpcHex(tx.value);
    }
    if (tx.gas !== undefined) {
      txObject.gas = toRpcHex(tx.gas);
    }

    try {
      const returnData = await this.request<Hex>('eth_call', [txObject, 'latest']);
      return { ok: true, returnData: returnData ?? '0x' };
    } catch (error) {
      if (error instanceof RpcResponseError) {
        const revertData = extractRevertData(error.data);
        return revertData !== undefined
          ? { ok: false, error: error.message, revertData }
          : { ok: false, error: error.message };
      }
      throw error;
    }
  }

  async estimateGas(tx: {
    from: Address;
    to: Address;
    data: Hex;
    value?: bigint;
    gas?: bigint;
  }): Promise<{ ok: true; gas: bigint } | { ok: false; error: string }> {
    const txObject: Record<string, string> = {
      from: tx.from,
      to: tx.to,
      data: tx.data,
    };
    if (tx.value !== undefined) {
      txObject.value = toRpcHex(tx.value);
    }
    if (tx.gas !== undefined) {
      txObject.gas = toRpcHex(tx.gas);
    }

    try {
      const gasHex = await this.request<Hex>('eth_estimateGas', [txObject]);
      return { ok: true, gas: hexToBigInt(gasHex) };
    } catch (error) {
      if (error instanceof RpcResponseError) {
        return { ok: false, error: error.message };
      }
      throw error;
    }
  }

  async getTransactionByHash(hash: Hex): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      'eth_getTransactionByHash',
      [hash],
    );
  }

  async getTransactionReceipt(hash: Hex): Promise<Record<string, unknown> | null> {
    return this.request<Record<string, unknown> | null>(
      'eth_getTransactionReceipt',
      [hash],
    );
  }

  async checkActivation(address: Address): Promise<ActivationStatus> {
    const [nonce, balanceWei] = await Promise.all([
      this.getTransactionCount(address),
      this.getBalance(address),
    ]);

    const isActivated = nonce > 0n || balanceWei > 0n;
    let reason: string;

    if (nonce > 0n && balanceWei > 0n) {
      reason = `Account is activated (nonce=${nonce}, balanceWei=${balanceWei}).`;
    } else if (nonce > 0n) {
      reason = `Account is activated via on-chain transaction history (nonce=${nonce}, balanceWei=0).`;
    } else if (balanceWei > 0n) {
      reason = `Account is activated via non-zero PROS balance (nonce=0, balanceWei=${balanceWei}).`;
    } else {
      reason =
        'Account is unactivated on Pharos Atlantic (nonce=0, balanceWei=0). Activate once with an initial PROS deposit or transaction before sending Type 0x53 sponsored transactions.';
    }

    return {
      address,
      isActivated,
      nonce,
      balanceWei,
      reason,
    };
  }

  private async readPoolAccount(address: Address): Promise<SponsorPoolAccountState> {
    const [balanceWei, code] = await Promise.all([
      this.getBalance(address),
      this.getCode(address),
    ]);
    return {
      address,
      balanceWei,
      hasCode: code !== '0x' && code !== '0x0' && code.length > 2,
    };
  }

  private async readOptionalChallengeSponsorMeta(
    registryAddress: Address,
    challengeAddress: Address,
  ): Promise<Omit<ChallengeSponsorPoolState, keyof SponsorPoolAccountState>> {
    const safeDecode = async <T>(
      to: Address,
      data: Hex,
      decoder: (returnData: Hex) => T,
    ): Promise<T | undefined> => {
      try {
        const res = await this.call({ to, data });
        if (!res.ok || !res.returnData || res.returnData.length < 66) {
          return undefined;
        }
        return decoder(res.returnData);
      } catch {
        return undefined;
      }
    };

    const [lockedBalanceWei, maxGasPriceWei, withdrawalTuple, paused] =
      await Promise.all([
        safeDecode(
          registryAddress,
          encodeFunctionData({
            abi: SPONSOR_REGISTRY_ABI,
            functionName: 'lockedBalanceOf',
            args: [challengeAddress],
          }),
          (data) =>
            decodeFunctionResult({
              abi: SPONSOR_REGISTRY_ABI,
              functionName: 'lockedBalanceOf',
              data,
            }),
        ),
        safeDecode(
          registryAddress,
          encodeFunctionData({
            abi: SPONSOR_REGISTRY_ABI,
            functionName: 'maxGasPriceOf',
            args: [challengeAddress],
          }),
          (data) =>
            decodeFunctionResult({
              abi: SPONSOR_REGISTRY_ABI,
              functionName: 'maxGasPriceOf',
              data,
            }),
        ),
        safeDecode(
          registryAddress,
          encodeFunctionData({
            abi: SPONSOR_REGISTRY_ABI,
            functionName: 'withdrawalOf',
            args: [challengeAddress],
          }),
          (data) =>
            decodeFunctionResult({
              abi: SPONSOR_REGISTRY_ABI,
              functionName: 'withdrawalOf',
              data,
            }),
        ),
        safeDecode(
          challengeAddress,
          encodeFunctionData({
            abi: CHALLENGE_SPONSOR_ABI,
            functionName: 'paused',
          }),
          (data) =>
            decodeFunctionResult({
              abi: CHALLENGE_SPONSOR_ABI,
              functionName: 'paused',
              data,
            }),
        ),
      ]);

    const pendingWithdrawalAmountWei = withdrawalTuple
      ? withdrawalTuple[0]
      : undefined;

    return {
      ...(lockedBalanceWei !== undefined ? { lockedBalanceWei } : {}),
      ...(maxGasPriceWei !== undefined ? { maxGasPriceWei } : {}),
      ...(pendingWithdrawalAmountWei !== undefined
        ? { pendingWithdrawalAmountWei }
        : {}),
      ...(paused !== undefined ? { paused } : {}),
    };
  }

  async getSponsorPoolSnapshot(): Promise<SponsorPoolSnapshot> {
    const registryAddress = PHAROS_ATLANTIC.contracts.sponsorRegistry;
    const challengeAddress = PHAROS_ATLANTIC.contracts.challengeSponsor;

    const [
      blockNumber,
      faucetSponsor,
      targetedSponsor,
      sponsorVault,
      challengeBase,
      challengeMeta,
    ] = await Promise.all([
      this.getBlockNumber(),
      this.readPoolAccount(PHAROS_ATLANTIC.contracts.faucetSponsor),
      this.readPoolAccount(PHAROS_ATLANTIC.contracts.targetedSponsor),
      this.readPoolAccount(registryAddress),
      this.readPoolAccount(challengeAddress),
      this.readOptionalChallengeSponsorMeta(registryAddress, challengeAddress),
    ]);

    return {
      blockNumber,
      rpcUrl: this.rpcUrl,
      faucetSponsor,
      targetedSponsor,
      sponsorVault,
      challengeSponsor: {
        ...challengeBase,
        ...challengeMeta,
      },
    };
  }
}
