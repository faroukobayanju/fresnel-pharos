import { describe, expect, it, vi } from 'vitest';
import {
  PHAROS_ATLANTIC,
  decodeSponsoredTransaction,
  encodeCheckPaymentCall,
  encodeReferenceAppRun,
  encodeWillPayCall,
  type Address,
  type FeeAttributionReport,
  type FlightCheckRpcClient,
  type GuardVerdict,
  type Hex,
  type PaymentContext,
  type SponsorTxSigner,
} from '@pharos-flightcheck/sdk';
import { main, type CliDeps } from '../src/index.js';
import {
  formatAttributionReport,
  formatGuardVerdict,
  formatSponsorPoolSnapshot,
} from '../src/format.js';

const SENDER_A = '0x8fd379246834eac74B8419FfdA202CF8051F7A03' as Address;
const SENDER_B = '0x88f9B82462f6C4bf4a0Fb15e5c3971559a316e7f' as Address;
const SENDER_C = '0xe8acf143AFbF8B1371A20ea934D334180190Eac1' as Address;
const BONUS_1 = '0xA84585fb6728f413d4d89eC972c45E94686bf38e' as Address;
const BONUS_2 = '0x46a23E25df9A0F6c18729ddA9Ad1aF3b6A131160' as Address;

const PRIV_A =
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Hex;
const PRIV_B =
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Hex;
const PRIV_C =
  '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' as Hex;
const PRIV_BONUS_1 =
  '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' as Hex;
const PRIV_BONUS_2 =
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' as Hex;

const VALID_TX_HASH =
  '0x9c0a32a1de28de69ce048526e11a252820766cb9f1fe5385e3b1ba91b72c1b93' as Hex;
const RUN_1_DATA = encodeReferenceAppRun(1n);
const RUN_0_DATA = encodeReferenceAppRun(0n);
const MINT_0_DATA =
  '0xa0712d680000000000000000000000000000000000000000000000000000000000000000' as Hex;
const TARGET_APP = PHAROS_ATLANTIC.contracts.referenceApp;

function encodeBoolReturn(value: boolean): Hex {
  return value
    ? ('0x0000000000000000000000000000000000000000000000000000000000000001' as Hex)
    : ('0x0000000000000000000000000000000000000000000000000000000000000000' as Hex);
}

function encodeAddressPayerData(addr: Address): Hex {
  return `0x${addr.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
}

function encodeSponsorLog(sender: Address, target: Address, feeOrFlag = 1n, gasLimit = 150000n) {
  const padAddr = (a: Address) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
  const padU256 = (v: bigint) => v.toString(16).padStart(64, '0');
  return {
    address: PHAROS_ATLANTIC.contracts.targetedSponsor,
    topics: [PHAROS_ATLANTIC.targetedSponsorLogTopic0, padAddr(sender), padAddr(target)],
    data: `0x${padU256(feeOrFlag)}${padU256(gasLimit)}` as Hex,
  };
}

function makeMockRpc(overrides?: Partial<FlightCheckRpcClient>): FlightCheckRpcClient {
  const sampleCtx: PaymentContext = {
    chainId: BigInt(PHAROS_ATLANTIC.chainId),
    sender: SENDER_B,
    nonce: 1n,
    gasLimit: 150_000n,
    maxFeePerGas: 10_000_000_000n,
    maxPriorityFeePerGas: 0n,
    calls: [{ to: TARGET_APP, value: 0n, data: RUN_1_DATA }],
    payerData: '0x',
  };
  const checkPaymentSelector = encodeCheckPaymentCall(sampleCtx).slice(0, 10).toLowerCase();

  const mock = {
    rpcUrl: PHAROS_ATLANTIC.rpcUrl,
    getBlockNumber: vi.fn(async () => 42_000_000n),
    getBalance: vi.fn(async (addr: Address, blockTag?: bigint | 'latest') => {
      const lower = addr.toLowerCase();
      if (lower === SENDER_C.toLowerCase()) {
        return 0n;
      }
      if (lower === '0xc0de00000000000000000000000000000000c0de') {
        return 0n;
      }
      if (lower === PHAROS_ATLANTIC.contracts.sponsorVault.toLowerCase()) {
        return blockTag === 41_999_999n
          ? 5_000_000_000_000_000_000n
          : 4_999_950_000_000_000_000n;
      }
      if (lower === PHAROS_ATLANTIC.contracts.faucetSponsor.toLowerCase()) {
        return 2_000_000_000_000_000_000n;
      }
      if (lower === PHAROS_ATLANTIC.contracts.targetedSponsor.toLowerCase()) {
        return 1_000_000_000_000_000_000n;
      }
      return 100_000_000_000_000_000n;
    }),
    getTransactionCount: vi.fn(async (addr: Address) => {
      const lower = addr.toLowerCase();
      if (
        lower === SENDER_C.toLowerCase() ||
        lower === '0xc0de00000000000000000000000000000000c0de'
      ) {
        return 0n;
      }
      return 2n;
    }),
    getCode: vi.fn(async () => '0x60806040' as Hex),
    checkActivation: vi.fn(async (addr: Address) => {
      const lower = addr.toLowerCase();
      if (
        lower === SENDER_C.toLowerCase() ||
        lower === '0xc0de00000000000000000000000000000000c0de'
      ) {
        return {
          address: addr,
          isActivated: false,
          nonce: 0n,
          balanceWei: 0n,
          reason: 'Account is unactivated on Pharos Atlantic (nonce=0, balanceWei=0).',
        };
      }
      return {
        address: addr,
        isActivated: true,
        nonce: 2n,
        balanceWei: 100_000_000_000_000_000n,
        reason: 'Account is activated (nonce=2, balanceWei=100000000000000000).',
      };
    }),
    estimateGas: vi.fn(async () => ({ ok: true as const, gas: 85_000n })),
    call: vi.fn(async (tx: { to: Address; data: Hex }) => {
      if (tx.data.toLowerCase().startsWith(PHAROS_ATLANTIC.willPaySelector)) {
        return { ok: true as const, returnData: encodeBoolReturn(true) };
      }
      if (tx.data.toLowerCase().startsWith(checkPaymentSelector)) {
        const remaining = 410_000_000_000_000_000_000n.toString(16).padStart(64, '0');
        return {
          ok: true as const,
          returnData: `0x${'0'.repeat(64)}${remaining}` as Hex,
        };
      }
      if (
        tx.data.toLowerCase() === RUN_0_DATA.toLowerCase() ||
        tx.data.toLowerCase() === MINT_0_DATA.toLowerCase()
      ) {
        return { ok: false as const, error: 'execution reverted: ZeroInput()' };
      }
      return { ok: true as const, returnData: '0x' as Hex };
    }),
    getTransactionByHash: vi.fn(async (hash: Hex) => ({
      hash,
      type: '0x53',
      from: SENDER_B,
      to: PHAROS_ATLANTIC.contracts.targetedSponsor,
      value: '0x0',
      gasPrice: '0x3b9aca00',
      input: encodeWillPayCall(sampleCtx),
    })),
    getTransactionReceipt: vi.fn(async (hash: Hex) => ({
      transactionHash: hash,
      type: '0x53',
      status: '0x1',
      blockNumber: '0x280de80',
      transactionIndex: '0x0',
      from: SENDER_B,
      to: PHAROS_ATLANTIC.contracts.targetedSponsor,
      gasUsed: '0xc350',
      effectiveGasPrice: '0x3b9aca00',
      logs: [encodeSponsorLog(SENDER_B, TARGET_APP)],
    })),
    getSponsorPoolSnapshot: vi.fn(async () => ({
      blockNumber: 42_000_000n,
      rpcUrl: PHAROS_ATLANTIC.rpcUrl,
      faucetSponsor: {
        address: PHAROS_ATLANTIC.contracts.faucetSponsor,
        balanceWei: 2_000_000_000_000_000_000n,
        hasCode: true,
      },
      targetedSponsor: {
        address: PHAROS_ATLANTIC.contracts.targetedSponsor,
        balanceWei: 1_000_000_000_000_000_000n,
        hasCode: true,
      },
      sponsorVault: {
        address: PHAROS_ATLANTIC.contracts.sponsorVault,
        balanceWei: 4_999_950_000_000_000_000n,
        hasCode: true,
      },
      challengeSponsor: {
        address: PHAROS_ATLANTIC.contracts.challengeSponsor,
        balanceWei: 0n,
        hasCode: true,
        lockedBalanceWei: 410_000_000_000_000_000_000n,
        maxGasPriceWei: 10_000_000_000n,
        pendingWithdrawalAmountWei: 0n,
        paused: false,
      },
    })),
    ...overrides,
  };

  return mock as unknown as FlightCheckRpcClient;
}

function captureDeps(overrides?: Partial<CliDeps>) {
  let stdoutText = '';
  let stderrText = '';
  const files = new Map<string, string>();
  const mockRpc = makeMockRpc();

  const deps: CliDeps = {
    stdout: (chunk) => {
      stdoutText += chunk;
    },
    stderr: (chunk) => {
      stderrText += chunk;
    },
    env: {},
    cwd: '/virtual-repo',
    color: false,
    rpcFactory: () => mockRpc,
    readFile: async (filePath) => {
      const content = files.get(filePath);
      if (content === undefined) {
        throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
      }
      return content;
    },
    writeFile: async (filePath, content) => {
      files.set(filePath, content);
    },
    mkdir: async () => undefined,
    now: () => new Date('2026-12-14T23:59:00.000Z'),
    ...overrides,
  };

  return {
    deps,
    mockRpc,
    getStdout: () => stdoutText,
    getStderr: () => stderrText,
    files,
  };
}

describe('CLI arg parsing & help output', () => {
  it('prints help with all 4 subcommands and returns 0 for --help', async () => {
    const { deps, getStdout, getStderr } = captureDeps();
    const code = await main(['--help'], deps);

    expect(code).toBe(0);
    expect(getStderr()).toBe('');
    const out = getStdout();
    expect(out).toContain('pharos-flightcheck');
    expect(out).toContain('monitor');
    expect(out).toContain('inspect');
    expect(out).toContain('preflight');
    expect(out).toContain('verify');
    expect(out).toContain('--json');
    expect(out).toContain('--rpc');
  });

  it('prints help and exits 1 on unknown subcommand', async () => {
    const { deps, getStdout, getStderr } = captureDeps();
    const code = await main(['unknown-cmd'], deps);

    expect(code).toBe(1);
    expect(getStdout()).toBe('');
    const err = getStderr();
    expect(err).toContain('unknown-cmd');
    expect(err).toContain('Usage:');
  });

  it('exits 1 without calling RPC when inspect txHash is invalid', async () => {
    const { deps, mockRpc, getStderr } = captureDeps();
    const code = await main(['inspect', 'not-a-hash'], deps);

    expect(code).toBe(1);
    expect(getStderr()).toContain('txHash');
    expect(mockRpc.getTransactionByHash).not.toHaveBeenCalled();
  });

  it('exits 1 without calling RPC when preflight required flags are missing', async () => {
    const { deps, mockRpc, getStderr } = captureDeps();
    const code = await main(['preflight', '--sender', SENDER_A], deps);

    expect(code).toBe(1);
    expect(getStderr()).toContain('--target');
    expect(mockRpc.call).not.toHaveBeenCalled();
  });
});

describe('formatters & --json serialization', () => {
  it('formatGuardVerdict produces clean structured text for ALLOW and BLOCK', () => {
    const allowVerdict: GuardVerdict = {
      verdict: 'ALLOW',
      safeToBroadcast: true,
      estimatedQuotaRisk: 'NONE',
      estimatedGas: 85_000n,
      summary: 'All 7 preflight checks passed.',
      checks: [
        {
          id: 'chain-id',
          name: 'Chain ID Verification',
          severity: 'PASS',
          passed: true,
          message: 'Chain ID matches Pharos Atlantic Testnet (688689).',
        },
      ],
    };

    const allowText = formatGuardVerdict(allowVerdict, { color: false });
    expect(allowText).toContain('ALLOW');
    expect(allowText).toContain('NONE');
    expect(allowText).toContain('85000');
    expect(allowText).toContain('[PASS]');
    expect(allowText).toContain('chain-id');
    expect(allowText).not.toContain('[object Object]');

    const blockVerdict: GuardVerdict = {
      verdict: 'BLOCK',
      safeToBroadcast: false,
      estimatedQuotaRisk: 'SPONSOR_REVERT_DRAIN',
      summary: 'Blocked by willpay-and-target-sim',
      checks: [
        {
          id: 'willpay-and-target-sim',
          name: 'willPay & Target Call Simulation',
          severity: 'BLOCK',
          passed: false,
          message: 'Target reverted; broadcasting drains sponsor quota!',
          remediation: 'Fix the reverting calldata.',
        },
      ],
    };

    const blockText = formatGuardVerdict(blockVerdict, { color: false });
    expect(blockText).toContain('BLOCK');
    expect(blockText).toContain('SPONSOR_REVERT_DRAIN');
    expect(blockText).toContain('Fix the reverting calldata.');
  });

  it('formatAttributionReport produces clean structured text with wei deltas and explorer link', () => {
    const report: FeeAttributionReport = {
      txHash: VALID_TX_HASH,
      explorerUrl: `${PHAROS_ATLANTIC.explorerUrl}/tx/${VALID_TX_HASH}`,
      blockNumber: 42_000_000n,
      transactionIndex: 0,
      txType: '0x53',
      status: 'success',
      from: SENDER_B,
      to: PHAROS_ATLANTIC.contracts.targetedSponsor,
      sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
      target: TARGET_APP,
      gasUsed: 50_000n,
      effectiveGasPrice: 1_000_000_000n,
      totalFeeWei: 50_000_000_000_000n,
      senderBalance: {
        address: SENDER_B,
        beforeWei: 100_000_000_000_000_000n,
        afterWei: 100_000_000_000_000_000n,
        deltaWei: 0n,
      },
      sponsorBalance: {
        address: PHAROS_ATLANTIC.contracts.sponsorVault,
        beforeWei: 5_000_000_000_000_000_000n,
        afterWei: 4_999_950_000_000_000_000n,
        deltaWei: -50_000_000_000_000n,
      },
      senderDeltaWei: 0n,
      sponsorDeltaMatchesFee: true,
      quotaDrainedOnRevert: false,
      feePayerClass: 'SPONSOR_PAID_SUCCESS',
      evidenceSource: 'archive-state',
      decodedLog: {
        sponsor: PHAROS_ATLANTIC.contracts.targetedSponsor,
        sender: SENDER_B,
        target: TARGET_APP,
        feeOrFlag: 1n,
        gasLimit: 150_000n,
      },
      decodedWillPay: null,
      narrative: 'Sponsor covered 50000000000000 wei.',
    };

    const text = formatAttributionReport(report, { color: false });
    expect(text).toContain(VALID_TX_HASH);
    expect(text).toContain('SPONSOR_PAID_SUCCESS');
    expect(text).toContain('50000000000000');
    expect(text).toContain('archive-state');
    expect(text).toContain(report.explorerUrl);
    expect(text).not.toContain('[object Object]');
  });

  it('preflight returns 0 on ALLOW, 2 on BLOCK, and valid BigInt-safe JSON with --json', async () => {
    const allowCapture = captureDeps();
    const allowCode = await main(
      [
        'preflight',
        '--sender',
        SENDER_B,
        '--target',
        TARGET_APP,
        '--data',
        RUN_1_DATA,
        '--gas',
        '150000',
        '--json',
      ],
      allowCapture.deps,
    );

    expect(allowCode).toBe(0);
    const allowJson = JSON.parse(allowCapture.getStdout());
    expect(allowJson.verdict).toBe('ALLOW');
    expect(allowJson.safeToBroadcast).toBe(true);
    expect(allowJson.estimatedGas).toBe('85000');

    const blockCapture = captureDeps();
    const blockCode = await main(
      [
        'preflight',
        '--sender',
        SENDER_B,
        '--target',
        TARGET_APP,
        '--data',
        RUN_0_DATA,
        '--gas',
        '150000',
        '--json',
      ],
      blockCapture.deps,
    );

    expect(blockCode).toBe(2);
    const blockJson = JSON.parse(blockCapture.getStdout());
    expect(blockJson.verdict).toBe('BLOCK');
    expect(blockJson.safeToBroadcast).toBe(false);
    expect(blockJson.estimatedQuotaRisk).toBe('SPONSOR_REVERT_DRAIN');
  });

  it('inspect and monitor emit valid BigInt-safe JSON when --json is passed', async () => {
    const inspectCap = captureDeps();
    const inspectCode = await main(['inspect', VALID_TX_HASH, '--json'], inspectCap.deps);
    expect(inspectCode).toBe(0);
    const inspectJson = JSON.parse(inspectCap.getStdout());
    expect(inspectJson.txHash).toBe(VALID_TX_HASH);
    expect(inspectJson.totalFeeWei).toBe('50000000000000');
    expect(inspectJson.feePayerClass).toBe('SPONSOR_PAID_SUCCESS');

    const monitorCap = captureDeps();
    const monitorCode = await main(['monitor', '--json'], monitorCap.deps);
    expect(monitorCode).toBe(0);
    const monitorJson = JSON.parse(monitorCap.getStdout());
    expect(monitorJson.blockNumber).toBe('42000000');
    expect(monitorJson.faucetSponsor.address).toBe(PHAROS_ATLANTIC.contracts.faucetSponsor);
    expect(monitorJson.targetedSponsor.address).toBe(PHAROS_ATLANTIC.contracts.targetedSponsor);
    expect(monitorJson.sponsorVault.address).toBe(PHAROS_ATLANTIC.contracts.sponsorVault);
    expect(monitorJson.challengeSponsor.address).toBe(PHAROS_ATLANTIC.contracts.challengeSponsor);
    expect(monitorJson.challengeSponsor.lockedBalanceWei).toBe('410000000000000000000');

    const monitorText = formatSponsorPoolSnapshot(
      await makeMockRpc().getSponsorPoolSnapshot(),
      { color: false },
    );
    expect(monitorText).toContain('ChallengeSponsor');
    expect(monitorText).toContain('410 PROS');
    expect(monitorText).toContain('SponsorRegistry');
  });
});

describe('verify command & secret redaction (Review Focus #3)', () => {
  it('verify --dry-run writes proof & receipts without leaking env private keys', async () => {
    const { deps, files, getStdout, getStderr } = captureDeps({
      env: {
        ACCOUNT_A_PRIVATE_KEY: PRIV_A,
        ACCOUNT_B_PRIVATE_KEY: PRIV_B,
        ACCOUNT_C_PRIVATE_KEY: PRIV_C,
        BONUS_C_ACCOUNT_1_PRIVATE_KEY: PRIV_BONUS_1,
        BONUS_C_ACCOUNT_2_PRIVATE_KEY: PRIV_BONUS_2,
      },
      deriveAddress: async (pk) => {
        if (pk === PRIV_A) return SENDER_A;
        if (pk === PRIV_B) return SENDER_B;
        if (pk === PRIV_C) return SENDER_C;
        if (pk === PRIV_BONUS_1) return BONUS_1;
        return BONUS_2;
      },
    });

    const code = await main(
      ['verify', '--dry-run', '--out', '/tmp/flightcheck-dry/SUBMISSION_PROOF.md'],
      deps,
    );

    expect(code).toBe(0);
    expect(getStderr()).toBe('');

    const proof = files.get('/tmp/flightcheck-dry/SUBMISSION_PROOF.md');
    const receipts = files.get('/tmp/flightcheck-dry/evidence/receipts.json');
    expect(proof).toBeDefined();
    expect(receipts).toBeDefined();

    for (const secret of [PRIV_A, PRIV_B, PRIV_C, PRIV_BONUS_1, PRIV_BONUS_2]) {
      const bare = secret.slice(2);
      expect(getStdout()).not.toContain(bare);
      expect(getStderr()).not.toContain(bare);
      expect(proof!).not.toContain(bare);
      expect(receipts!).not.toContain(bare);
    }

    expect(proof!).toContain('## 1. Network & Sponsor Contracts');
    expect(proof!).toContain('## 4. Boundary A');
    expect(proof!).toContain('## 5. Boundary B');
    const parsedReceipts = JSON.parse(receipts!);
    expect(parsedReceipts.accountBAddress).toBe(SENDER_B);
  });

  it('verify live mode executes full sequence with real create0x53Signer() (no mock signer) & never leaks keys', async () => {
    const broadcastedRawTxs: Hex[] = [];

    const { deps, files, getStdout, getStderr } = captureDeps({
      env: {
        ACCOUNT_A_PRIVATE_KEY: PRIV_A,
        ACCOUNT_B_PRIVATE_KEY: PRIV_B,
        ACCOUNT_C_PRIVATE_KEY: PRIV_C,
        BONUS_C_ACCOUNT_1_PRIVATE_KEY: PRIV_BONUS_1,
        BONUS_C_ACCOUNT_2_PRIVATE_KEY: PRIV_BONUS_2,
      },
      broadcastTx: async (rawTx) => {
        broadcastedRawTxs.push(rawTx);
        const suffix = broadcastedRawTxs.length.toString(16).padStart(64, '0');
        return `0x${suffix}` as Hex;
      },
      waitForReceipt: async () => undefined,
    });

    const code = await main(
      ['verify', '--broadcast', '--out', '/tmp/flightcheck-live/SUBMISSION_PROOF.md'],
      deps,
    );
    expect(getStderr()).toBe('');
    expect(code).toBe(0);
    expect(broadcastedRawTxs.length).toBeGreaterThanOrEqual(4);

    // Every broadcast tx must be a valid native Type 0x53 RLP envelope recovering the exact EOA sender
    const decodedSenders = new Set<string>();
    for (const rawTx of broadcastedRawTxs) {
      expect(rawTx.startsWith('0x53')).toBe(true);
      const decoded = await decodeSponsoredTransaction(rawTx);
      expect(decoded.payer).toBe(PHAROS_ATLANTIC.contracts.challengeSponsor);
      expect(decoded.to).toBe(PHAROS_ATLANTIC.contracts.referenceApp);
      decodedSenders.add(decoded.sender.toLowerCase());
    }
    expect(decodedSenders.has(SENDER_B.toLowerCase())).toBe(true);
    expect(decodedSenders.has(BONUS_1.toLowerCase())).toBe(true);
    expect(decodedSenders.has(BONUS_2.toLowerCase())).toBe(true);

    const proof = files.get('/tmp/flightcheck-live/SUBMISSION_PROOF.md')!;
    const receipts = files.get('/tmp/flightcheck-live/evidence/receipts.json')!;
    expect(proof).toContain('## 3. Account B Control Transaction');
    expect(proof).toContain('## 6. Optional Bonus C');
    expect(proof).toContain('ChallengeSponsor');
    expect(proof).toContain('PROS');

    for (const secret of [PRIV_A, PRIV_B, PRIV_C, PRIV_BONUS_1, PRIV_BONUS_2]) {
      const bare = secret.slice(2);
      expect(getStdout()).not.toContain(bare);
      expect(proof).not.toContain(bare);
      expect(receipts).not.toContain(bare);
    }
  });

  it('verify live mode supports custom injected signer override cleanly', async () => {
    let broadcastCounter = 0;
    const signer: SponsorTxSigner = {
      mode: 'custom-rpc',
      signSponsoredTx: vi.fn(async ({ ctx }) => {
        return `0x53${ctx.sender.slice(2)}${ctx.nonce.toString(16).padStart(4, '0')}` as Hex;
      }),
    };

    const { deps, getStderr } = captureDeps({
      env: {
        ACCOUNT_A_PRIVATE_KEY: PRIV_A,
        ACCOUNT_B_PRIVATE_KEY: PRIV_B,
        ACCOUNT_C_PRIVATE_KEY: PRIV_C,
      },
      signer,
      broadcastTx: async () => {
        broadcastCounter += 1;
        return `0x${broadcastCounter.toString(16).padStart(64, '0')}` as Hex;
      },
      waitForReceipt: async () => undefined,
    });

    const code = await main(['verify', '--out', '/tmp/flightcheck-custom-signer/SUBMISSION_PROOF.md'], deps);
    expect(getStderr()).toBe('');
    expect(code).toBe(0);
    expect(broadcastCounter).toBeGreaterThanOrEqual(2);
  });

  it('verify refuses to emit stdout or files if RPC/output leaks an env private key', async () => {
    const leakyRpc = makeMockRpc({
      call: vi.fn(async (tx: { data: Hex }) => {
        if (tx.data.toLowerCase().startsWith(PHAROS_ATLANTIC.willPaySelector)) {
          return { ok: true as const, returnData: encodeBoolReturn(true) };
        }
        return {
          ok: false as const,
          error: `reverted with leaked key ${PRIV_B}`,
        };
      }),
    });

    const { deps, files, getStdout, getStderr } = captureDeps({
      env: {
        ACCOUNT_A_PRIVATE_KEY: PRIV_A,
        ACCOUNT_B_PRIVATE_KEY: PRIV_B,
        ACCOUNT_C_PRIVATE_KEY: PRIV_C,
      },
      deriveAddress: async (pk) => {
        if (pk === PRIV_A) return SENDER_A;
        if (pk === PRIV_B) return SENDER_B;
        return SENDER_C;
      },
      rpcFactory: () => leakyRpc,
    });

    const code = await main(
      ['verify', '--dry-run', '--out', '/tmp/flightcheck-leak/SUBMISSION_PROOF.md'],
      deps,
    );

    expect(code).toBe(1);
    expect(files.get('/tmp/flightcheck-leak/SUBMISSION_PROOF.md')).toBeUndefined();
    expect(files.get('/tmp/flightcheck-leak/evidence/receipts.json')).toBeUndefined();
    expect(getStdout()).not.toContain(PRIV_B.slice(2));
    expect(getStderr()).not.toContain(PRIV_B.slice(2));
    expect(getStderr()).toContain('secret');
  });

  it('verify loads .env secrets without echoing them and refuses .env leaks in output', async () => {
    const dotEnvContent = [
      `ACCOUNT_A_PRIVATE_KEY=${PRIV_A}`,
      `ACCOUNT_B_PRIVATE_KEY=${PRIV_B}`,
      `ACCOUNT_C_PRIVATE_KEY=${PRIV_C}`,
    ].join('\n');

    const { deps, files, getStdout, getStderr } = captureDeps({
      readFile: async (filePath) => {
        if (filePath.endsWith('/.env')) {
          return dotEnvContent;
        }
        throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
      },
      deriveAddress: async (pk) => {
        if (pk === PRIV_A) return SENDER_A;
        if (pk === PRIV_B) return SENDER_B;
        return SENDER_C;
      },
    });

    const code = await main(
      ['verify', '--dry-run', '--out', '/tmp/flightcheck-dotenv/SUBMISSION_PROOF.md'],
      deps,
    );

    expect(code).toBe(0);
    expect(getStderr()).toBe('');
    const proof = files.get('/tmp/flightcheck-dotenv/SUBMISSION_PROOF.md')!;
    const receipts = files.get('/tmp/flightcheck-dotenv/evidence/receipts.json')!;
    expect(getStdout()).not.toContain(PRIV_A.slice(2));
    expect(proof).not.toContain(PRIV_B.slice(2));
    expect(receipts).not.toContain(PRIV_C.slice(2));
  });

  it('passes --rpc override to rpcFactory across commands', async () => {
    const seenUrls: Array<string | undefined> = [];
    const { deps } = captureDeps({
      rpcFactory: (rpcUrl) => {
        seenUrls.push(rpcUrl);
        return makeMockRpc();
      },
    });

    const code = await main(['monitor', '--rpc', 'https://custom-rpc.example'], deps);
    expect(code).toBe(0);
    expect(seenUrls).toEqual(['https://custom-rpc.example']);
  });

  it('verify fails cleanly in live mode when required private keys are missing', async () => {
    const { deps, getStderr } = captureDeps({
      env: { ACCOUNT_A_PRIVATE_KEY: PRIV_A },
    });

    const code = await main(['verify'], deps);
    expect(code).toBe(1);
    expect(getStderr()).toContain('ACCOUNT_B_PRIVATE_KEY');
    expect(getStderr()).not.toContain(PRIV_A.slice(2));
  });

  it('verify redacts .env-only raw private keys from thrown errors on stderr', async () => {
    const dotEnvOnlyKey =
      '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
    const dotEnvContent = [
      `ACCOUNT_A_PRIVATE_KEY=${dotEnvOnlyKey}`,
      `ACCOUNT_B_PRIVATE_KEY=${PRIV_B}`,
      `ACCOUNT_C_PRIVATE_KEY=${PRIV_C}`,
    ].join('\n');

    const failingRpc = makeMockRpc({
      getSponsorPoolSnapshot: vi.fn(async () => {
        throw new Error(
          `RPC exploded while handling signer secret=${dotEnvOnlyKey} bare=${dotEnvOnlyKey.slice(2).toUpperCase()}`,
        );
      }),
    });

    const { deps, getStdout, getStderr } = captureDeps({
      env: {},
      readFile: async (filePath) => {
        if (filePath.endsWith('/.env')) {
          return dotEnvContent;
        }
        throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' });
      },
      deriveAddress: async (pk) => {
        if (pk === dotEnvOnlyKey) return SENDER_A;
        if (pk === PRIV_B) return SENDER_B;
        return SENDER_C;
      },
      rpcFactory: () => failingRpc,
    });

    const code = await main(['verify', '--dry-run'], deps);
    expect(code).toBe(1);
    expect(getStdout()).toBe('');
    expect(getStderr().toLowerCase()).not.toContain(dotEnvOnlyKey.slice(2));
    expect(getStderr()).toContain('[REDACTED]');
  });

  it('verify --dry-run uses 0xc0de...c0de fallback Account C, passes Boundary A1, and exits 0', async () => {
    const { deps, getStdout, getStderr } = captureDeps({ env: {} });

    const code = await main(['verify', '--dry-run', '--json'], deps);
    expect(code).toBe(0);
    expect(getStderr()).toBe('');
    const summary = JSON.parse(getStdout()) as {
      boundaryCount: number;
      passedCount: number;
    };
    expect(summary.boundaryCount).toBe(4);
    expect(summary.passedCount).toBe(4);
  });

  it('verify returns exit code 2 when any required boundary assertion fails', async () => {
    const brokenBoundaryRpc = makeMockRpc({
      call: vi.fn(async (tx: { to: Address; data: Hex }) => {
        if (tx.data.toLowerCase().startsWith(PHAROS_ATLANTIC.willPaySelector)) {
          return { ok: true as const, returnData: encodeBoolReturn(true) };
        }
        // Intentionally succeed on mint(0) so Boundary B1 fails to block
        return { ok: true as const, returnData: '0x' as Hex };
      }),
    });

    const { deps, getStdout } = captureDeps({
      env: {},
      rpcFactory: () => brokenBoundaryRpc,
    });

    const code = await main(['verify', '--dry-run', '--json'], deps);
    expect(code).toBe(2);
    const summary = JSON.parse(getStdout()) as {
      boundaryCount: number;
      passedCount: number;
    };
    expect(summary.passedCount).toBeLessThan(summary.boundaryCount);
  });
});
