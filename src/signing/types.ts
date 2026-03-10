export interface UnsignedTx {
    to: string;
    data: string;   // ABI-encoded calldata
    chainId: number;
}

export type SigningResult =
    | { type: 'submitted'; txHash: string; blockNumber: number; gasUsed: bigint }
    | { type: 'pending';   activityId: string; calldata: string };

export interface ISigner {
    signAndSend(tx: UnsignedTx): Promise<SigningResult>;
}

export type SignerConfig =
    | { type: 'keystore';      keystorePath: string; passwordEnvVar?: string }
    | { type: 'private-key';   envVar?: string }
    | { type: 'turnkey-sync';  organizationId: string; privateKeyId: string; apiPublicKey: string }
    | { type: 'turnkey-async'; organizationId: string; privateKeyId: string; apiPublicKey: string };

/** @internal Not yet implemented — do not call in production. Throws unconditionally. @throws Error */
export function resolveSignerFromConfig (_config: SignerConfig): ISigner {
    throw new Error('Signing not yet implemented. See src/signing/ in the next PR.');
}
