import * as fs from 'fs';
import * as path from 'path';

export interface ChainConfig {
    chainId: number;
    rpcUrl: string;
    distributorAddress: string;
    tokenAddress: string;
}

export interface PipelineConfig {
    chains: Record<string, ChainConfig>;
    backingRatio: number;
}

export interface EpochMetadata {
    epochId: string;
    generatedAt: string;
    root: string;
    totalDistributed: string;
    leafCount: number;
}

export const EPOCH_RE = /^epoch-(\d{2,})$/;
export const MANIFEST_FILE = 'epochs.json';

export function epochNum (epochId: string): number {
    const m = EPOCH_RE.exec(epochId);
    if (!m || m[1] === undefined) throw new Error(`Invalid epoch id: ${epochId}`);
    return parseInt(m[1], 10);
}

export function formatEpochId (n: number): string {
    if (!Number.isInteger(n) || n < 1) throw new Error(`Epoch number must be a positive integer, got ${n}`);
    return `epoch-${String(n).padStart(2, '0')}`;
}

/** Returns the epoch id that should be processed next (last completed + 1, or epoch-01 if empty). */
export function nextEpochId (manifest: EpochMetadata[]): string {
    const last = manifest[manifest.length - 1];
    if (!last) return 'epoch-01';
    return formatEpochId(epochNum(last.epochId) + 1);
}

/** Returns the epochId of the last completed epoch, or undefined if none. */
export function previousEpochId (manifest: EpochMetadata[]): string | undefined {
    return manifest[manifest.length - 1]?.epochId;
}

/** Reads the epoch manifest. Returns [] if the file does not exist. Throws on malformed JSON. */
export function readManifest (chainDir: string): EpochMetadata[] {
    const p = path.join(chainDir, MANIFEST_FILE);
    if (!fs.existsSync(p)) return [];
    const parsed: unknown = JSON.parse(fs.readFileSync(p, 'utf-8'));
    if (!Array.isArray(parsed)) {
        throw new Error(`Corrupt manifest at ${p}: expected array, got ${typeof parsed}`);
    }
    return parsed as EpochMetadata[];
}

/**
 * Appends one entry to the epoch manifest.
 * Creates chainDir and the manifest file if they do not exist.
 */
export function appendManifest (chainDir: string, entry: EpochMetadata): void {
    fs.mkdirSync(chainDir, { recursive: true });
    const existing = readManifest(chainDir);
    existing.push(entry);
    fs.writeFileSync(path.join(chainDir, MANIFEST_FILE), JSON.stringify(existing, null, 2));
}
