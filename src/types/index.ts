export interface ChainConfig {
    id: number;
    tokenAddress: string;
}

export interface Config {
    chains: Record<string, ChainConfig>;
}

export interface MerkleDropData {
    root: string;
    proofs: string[][];
}

// Re-export tree types for convenience
export type { TreeJson, ProofEntry } from '../lib/tree';
export type { ValidationResult } from '../lib/validate';
