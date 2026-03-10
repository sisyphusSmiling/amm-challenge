import * as fs from 'fs';
import * as path from 'path';
import { generateTreeJson, loadDistributionInput, TreeJson } from '../src/lib/tree';
import { ValidationResult } from '../src/lib/validate';
import { SignerConfig } from '../src/signing/types';

export interface ChainConfig {
    chainId: number;
    rpcUrl: string;
    distributorAddress: string;
    tokenAddress: string;
    signer?: SignerConfig;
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

/**
 * Per-epoch signing artifact written alongside tree.json.
 * Contains epoch metadata AND the unsigned calldata for setMerkleRoot().
 * Read by validate.ts (crossCheckProposal) and propose.ts (future signing).
 * calldata is '' until #73 fills it in.
 */
export interface ProposalJson {
    epochId: string;
    generatedAt: string;
    root: string;
    totalDistributed: string;
    leafCount: number;
    pipelineVersion: string;
    chain: string;
    chainId: number;
    distributorAddress: string;
    calldata: string;   // ABI-encoded setMerkleRoot(bytes32,uint256) — populated in #73
}

export class ConfigError extends Error {
    constructor (msg: string) { super(msg); }
}

/** Loads pipeline.config.json from cwd. Throws ConfigError on any problem. */
export function loadConfig (): PipelineConfig {
    const configPath = path.resolve(process.cwd(), 'pipeline.config.json');
    if (!fs.existsSync(configPath)) {
        throw new ConfigError(`[${configPath}] pipeline.config.json not found`);
    }
    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as PipelineConfig;
    if (typeof config.backingRatio !== 'number') {
        throw new ConfigError(`[${configPath}] missing required field "backingRatio"`);
    }
    if (typeof config.chains !== 'object' || config.chains === null || Array.isArray(config.chains)) {
        throw new ConfigError(`[${configPath}] missing required field "chains"`);
    }
    for (const [chainName, chainEntry] of Object.entries(config.chains)) {
        for (const field of ['rpcUrl', 'distributorAddress', 'tokenAddress'] as const) {
            const val = chainEntry[field];
            if (typeof val !== 'string' || !val) {
                throw new ConfigError(`[${configPath}] chain '${chainName}' is missing required field '${field}'`);
            }
        }
    }
    return config;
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

/**
 * Re-derives the Merkle tree from distribution.json and verifies it matches tree.json.
 * Checks BOTH root and totalDistributed — catching both tree tampering and cumulative total drift.
 * Distinct from validateTreeJson Rule 1 (internal tree.json consistency via its own proofs).
 * @remarks Expensive — re-derives the full tree from distribution.json. Use for validation/auditing only, not in hot paths.
 */
export function crossCheckRoot (tree: TreeJson, distributionPath: string): ValidationResult {
    const derived = generateTreeJson(loadDistributionInput(distributionPath));
    const rootOk  = derived.root === tree.root;
    const totalOk = derived.totalDistributed === tree.totalDistributed;
    const passed  = rootOk && totalOk;
    const issues: string[] = [];
    if (!rootOk)  issues.push(`root: tree=${tree.root.slice(0, 10)}… derived=${derived.root.slice(0, 10)}…`);
    if (!totalOk) issues.push(`totalDistributed: tree=${tree.totalDistributed} derived=${derived.totalDistributed}`);
    return {
        rule: 'distribution-cross-check', passed,
        message: passed
            ? `root and totalDistributed match (${tree.root.slice(0, 10)}…)`
            : issues.join('; '),
    };
}

/**
 * Verifies proposal.json metadata fields are consistent with tree.json.
 * In #73, this also ABI-decodes calldata to confirm root + totalDistributed match.
 * Prevents blind signing: proposal.json must provably derive from this epoch's tree.
 */
export function crossCheckProposal (
    tree: TreeJson,
    proposal: ProposalJson,
): ValidationResult {
    const fields: Array<[string, unknown, unknown]> = [
        ['root',             proposal.root,             tree.root],
        ['totalDistributed', proposal.totalDistributed, tree.totalDistributed],
        ['leafCount',        proposal.leafCount,        tree.leafCount],
        ['generatedAt',      proposal.generatedAt,      tree.generatedAt],
    ];
    const mismatches = fields.filter(([, a, b]) => a !== b).map(([k]) => k);
    // TODO (#73): ABI-decode proposal.calldata, verify root + totalDistributed params match
    const passed = mismatches.length === 0;
    return {
        rule: 'proposal-consistency', passed,
        message: passed
            ? 'proposal.json consistent with tree.json'
            : `proposal.json mismatch on: ${mismatches.join(', ')}`,
    };
}

export function parseJsonFile<T> (filePath: string, label: string): T {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
    } catch (e) {
        if (e instanceof SyntaxError) {
            throw new ConfigError(`${label} at ${filePath} is not valid JSON`);
        }
        throw e;
    }
}

export function loadChainContext (config: PipelineConfig, chain: string): {
    chainConfig: ChainConfig;
    chainDir: string;
} {
    const chainConfig = config.chains[chain];
    if (!chainConfig) {
        const available = Object.keys(config.chains).join(', ');
        throw new ConfigError(`unknown chain '${chain}'. Available: ${available}`);
    }
    const chainDir = path.resolve(process.cwd(), 'distributions', chain);
    return { chainConfig, chainDir };
}

export function loadPreviousTree (chainDir: string, prevEpoch: string | undefined): TreeJson | undefined {
    if (!prevEpoch) return undefined;
    const prevTreePath = path.join(chainDir, prevEpoch, 'tree.json');
    if (!fs.existsSync(prevTreePath)) {
        throw new ConfigError(`previous tree.json not found at ${prevTreePath}`);
    }
    return parseJsonFile<TreeJson>(prevTreePath, 'previous tree.json');
}

export function parsePreviousArg (
    args: string[],
    env: Record<string, string | undefined>,
): string | undefined {
    let value: string | undefined;
    const idx = args.indexOf('--previous');
    if (idx !== -1) {
        value = args[idx + 1] ?? env.PIPELINE_PREVIOUS_EPOCH;
        if (!value) throw new ConfigError('--previous requires an epoch id argument');
    } else {
        value = env.PIPELINE_PREVIOUS_EPOCH;
    }
    if (value !== undefined && !EPOCH_RE.test(value)) {
        throw new ConfigError(`invalid previous epoch id '${value}' — must match epoch-NN (e.g. epoch-01)`);
    }
    return value;
}

export function parsePipelineArgs (
    argv: string[],
    env: Record<string, string | undefined>,
    options: { usage: string; requireEpochId: true; epochIdFromArg?: boolean },
): { chain: string; epochId: string; explicitPrevious: string | undefined };
export function parsePipelineArgs (
    argv: string[],
    env: Record<string, string | undefined>,
    options: { usage: string; requireEpochId?: false; epochIdFromArg?: boolean },
): { chain: string; epochId: string | undefined; explicitPrevious: string | undefined };
export function parsePipelineArgs (
    argv: string[],
    env: Record<string, string | undefined>,
    options: { usage: string; requireEpochId?: boolean; epochIdFromArg?: boolean },
): { chain: string; epochId: string | undefined; explicitPrevious: string | undefined } {
    const chain = argv[0] ?? env.PIPELINE_CHAIN;
    if (!chain) throw new ConfigError(`Usage: ${options.usage}`);

    let epochId: string | undefined;
    if (options.epochIdFromArg) {
        epochId = argv[1] ?? env.PIPELINE_EPOCH;
    } else {
        epochId = env.PIPELINE_EPOCH;
    }

    if (options.requireEpochId && !epochId) {
        throw new ConfigError(`epoch-id is required (argument or PIPELINE_EPOCH env)\nUsage: ${options.usage}`);
    }
    if (epochId !== undefined && !EPOCH_RE.test(epochId)) {
        const label = options.epochIdFromArg ? 'epoch-id' : 'PIPELINE_EPOCH';
        throw new ConfigError(`invalid ${label} '${epochId}' — must match epoch-NN (e.g. epoch-01)`);
    }

    const explicitPrevious = parsePreviousArg(argv, env);
    return { chain, epochId, explicitPrevious };
}
