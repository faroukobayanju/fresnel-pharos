import type {
  Address,
  FlightCheckRpcClient,
  Hex,
  SponsorTxSigner,
} from '@pharos-flightcheck/sdk';

export interface CliDeps {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  env?: Record<string, string | undefined>;
  cwd?: string;
  color?: boolean;
  rpcFactory?: (rpcUrl?: string) => FlightCheckRpcClient;
  readFile?: (filePath: string) => Promise<string>;
  writeFile?: (filePath: string, content: string) => Promise<void>;
  mkdir?: (dirPath: string, options?: { recursive?: boolean }) => Promise<unknown>;
  deriveAddress?: (privateKey: Hex) => Promise<Address>;
  signer?: SponsorTxSigner;
  broadcastTx?: (signedRawTx: Hex, rpc: FlightCheckRpcClient) => Promise<Hex>;
  waitForReceipt?: (rpc: FlightCheckRpcClient, txHash: Hex) => Promise<void>;
  now?: () => Date;
}

export interface CliRuntime {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  env: Record<string, string | undefined>;
  cwd: string;
  color: boolean;
  rpcFactory: (rpcUrl?: string) => FlightCheckRpcClient;
  readFile: (filePath: string) => Promise<string>;
  writeFile: (filePath: string, content: string) => Promise<void>;
  mkdir: (dirPath: string, options?: { recursive?: boolean }) => Promise<unknown>;
  deriveAddress: (privateKey: Hex) => Promise<Address>;
  signer?: SponsorTxSigner;
  broadcastTx: (signedRawTx: Hex, rpc: FlightCheckRpcClient) => Promise<Hex>;
  waitForReceipt: (rpc: FlightCheckRpcClient, txHash: Hex) => Promise<void>;
  now: () => Date;
}

export interface VerifySummary {
  mode: 'dry-run' | 'live';
  generatedAt: string;
  accountBAddress: Address;
  proofPath: string | null;
  receiptsPath: string | null;
  boundaryCount: number;
  passedCount: number;
  bonusCExecuted: boolean;
  reproCommands: string[];
  notes?: string;
}
