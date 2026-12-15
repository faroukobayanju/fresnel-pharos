import type { Address, Hex } from './types.js';

export const PHAROS_ATLANTIC = {
  name: 'Pharos Atlantic Testnet',
  chainId: 688689,
  chainIdHex: '0xa8231' as Hex,
  txType: '0x53' as Hex,
  gasToken: 'PROS',
  gasSymbol: 'PROS',
  rpcUrl: 'https://atlantic.dplabs-internal.com',
  explorerUrl: 'https://atlantic.pharosscan.xyz',
  contracts: {
    faucetSponsor: '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356' as Address,
    targetedSponsor: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66' as Address,
    challengeSponsor: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B' as Address,
    sponsorRegistry: '0x6971878d08a820dcd2ac83a879752788ade4f6c5' as Address,
    sponsorVault: '0x6971878d08a820dcd2ac83a879752788ade4f6c5' as Address,
    referenceApp: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983' as Address,
    legacyReferenceApp: '0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64' as Address,
    defaultReferenceApp: '0x3f7169745ef846c633aa8bd6b90c79f7d2ddcc64' as Address,
  },
  willPaySelector: '0x1e0cf379' as Hex,
  referenceAppRunSelector: '0xa444f5e9' as Hex,
  challengeMaxGasLimitPerTx: 300_000n,
  targetedSponsorLogTopic0:
    '0xb0cea34ae7776e233b4853d167b84e1b3c2cf280c406f3686b704fe85a9cf47b' as Hex,
  quotaReservedLogTopic0:
    '0x4efe7c07b1c032b2c32c584cfba83ea44201aebdfc312825258a9961cceba599' as Hex,
} as const;
