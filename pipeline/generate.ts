#!/usr/bin/env ts-node
// Usage: ts-node --project tsconfig.pipeline.json pipeline/generate.ts <chain> <epoch-id|--next> [--previous <epoch-id>]

import * as fs from 'fs';
import * as path from 'path';
import { generateTreeJson, loadDistributionInput, TreeJson } from '../src/lib/tree';
import { validateTreeJson, ValidationResult } from '../src/lib/validate';
import { version as pipelineVersion } from '../package.json';
import {
    EpochMetadata,
    EPOCH_RE, readManifest, appendManifest,
    nextEpochId, previousEpochId,
    loadConfig, ConfigError, ProposalJson,
} from './lib';

/**
 * Returns the epoch id to process.
 * When useNext=true: computes from manifest (pure, no I/O).
 * When useNext=false: returns rawEpochId (guaranteed non-undefined by parseArgs).
 */
function resolveEpochId (useNext: boolean, rawEpochId: string | undefined, manifest: EpochMetadata[]): string {
    if (useNext) return nextEpochId(manifest);
    if (!rawEpochId) {
        // Should never happen — parseArgs exits if !useNext && !rawEpochId
        console.error('Internal error: epochId missing');
        process.exit(1);
    }
    return rawEpochId;
}

function parseArgs (): { chain: string; epochId?: string; useNext: boolean; explicitPrevious?: string } {
    const args = process.argv.slice(2);

    const chain = args[0] ?? process.env.PIPELINE_CHAIN;
    if (!chain) {
        console.error('Usage: generate.ts <chain> <epoch-id|--next> [--previous <epoch-id>]');
        console.error('  Env vars: PIPELINE_CHAIN, PIPELINE_EPOCH, PIPELINE_NEXT=1, PIPELINE_PREVIOUS_EPOCH');
        process.exit(1);
    }

    const useNext = args.includes('--next') || process.env.PIPELINE_NEXT === '1';
    let epochId: string | undefined;

    if (!useNext) {
        epochId = args[1] ?? process.env.PIPELINE_EPOCH;
        if (!epochId) {
            console.error('Error: epoch-id is required, or pass --next to auto-detect next epoch from manifest');
            process.exit(1);
        }
        if (!EPOCH_RE.test(epochId)) {
            console.error(`Error: invalid epoch id '${epochId}' — must match epoch-NN (e.g. epoch-01)`);
            process.exit(1);
        }
    }

    let explicitPrevious: string | undefined;
    const prevIdx = args.indexOf('--previous');
    if (prevIdx !== -1) {
        explicitPrevious = args[prevIdx + 1] ?? process.env.PIPELINE_PREVIOUS_EPOCH;
        if (!explicitPrevious) {
            console.error('--previous requires an epoch id argument');
            process.exit(1);
        }
        if (!EPOCH_RE.test(explicitPrevious)) {
            console.error(`Error: invalid previous epoch id '${explicitPrevious}' — must match epoch-NN`);
            process.exit(1);
        }
    } else {
        explicitPrevious = process.env.PIPELINE_PREVIOUS_EPOCH;
        if (explicitPrevious !== undefined && !EPOCH_RE.test(explicitPrevious)) {
            console.error(`Error: invalid PIPELINE_PREVIOUS_EPOCH '${explicitPrevious}' — must match epoch-NN`);
            process.exit(1);
        }
    }

    return { chain, epochId, useNext, explicitPrevious };
}

async function main (): Promise<void> {
    const { chain, epochId: rawEpochId, useNext, explicitPrevious } = parseArgs();
    const config = loadConfig();

    const chainConfig = config.chains[chain];
    if (!chainConfig) {
        const available = Object.keys(config.chains).join(', ');
        console.error(`Error: unknown chain '${chain}'. Available: ${available}`);
        process.exit(1);
    }

    const chainDir = path.resolve(process.cwd(), 'distributions', chain);

    // Read manifest once — passed to all functions that need it
    const manifest  = readManifest(chainDir);
    const epochId   = resolveEpochId(useNext, rawEpochId, manifest);
    const prevEpoch = explicitPrevious ?? previousEpochId(manifest);

    console.log('\n=== Sway Distribution Pipeline ===');
    console.log(`Chain:      ${chain} (id: ${chainConfig.chainId})`);
    console.log(`Epoch:      ${epochId}`);
    if (prevEpoch) console.log(`Previous:   ${prevEpoch}`);
    console.log(`RPC URL:    ${chainConfig.rpcUrl}`);
    console.log(`Backing:    ${config.backingRatio}:1 (SWAY:USDC)`);
    console.log('');

    const epochDir         = path.join(chainDir, epochId);
    const distributionPath = path.join(epochDir, 'distribution.json');
    const outputPath       = path.join(epochDir, 'tree.json');

    if (!fs.existsSync(distributionPath)) {
        console.error(`Error: distribution.json not found at ${distributionPath}`);
        process.exit(1);
    }

    if (fs.existsSync(outputPath)) {
        console.error(`Error: tree.json already exists at ${outputPath}`);
        console.error('  Delete it manually to regenerate, or use a new epoch.');
        console.error('  If the manifest is stale, append the missing entry to epochs.json first.');
        process.exit(1);
    }

    console.log(`Loading distribution from ${distributionPath} ...`);
    const values = loadDistributionInput(distributionPath);
    console.log(`  ${values.length} entries loaded`);

    console.log('Generating Merkle tree ...');
    const tree = generateTreeJson(values);
    console.log(`  Root:   ${tree.root}`);
    console.log(`  Total:  ${tree.totalDistributed}`);
    console.log(`  Leaves: ${tree.leafCount}`);

    let previousTree: TreeJson | undefined;
    if (prevEpoch) {
        const prevTreePath = path.join(chainDir, prevEpoch, 'tree.json');
        if (!fs.existsSync(prevTreePath)) {
            console.error(`Error: previous tree.json not found at ${prevTreePath}`);
            process.exit(1);
        }
        previousTree = JSON.parse(fs.readFileSync(prevTreePath, 'utf-8')) as TreeJson;
    }

    console.log('\nValidating ...');
    const results: ValidationResult[] = validateTreeJson(tree, previousTree);
    let allPassed = true;
    for (const result of results) {
        const status = result.passed ? 'PASS' : 'FAIL';
        console.log(`  [${status}] ${result.rule}: ${result.message}`);
        if (!result.passed) allPassed = false;
    }

    if (!allPassed) {
        console.error('\nValidation FAILED — tree.json NOT written');
        process.exit(1);
    }

    console.log('\nWriting tree.json ...');
    fs.writeFileSync(outputPath, JSON.stringify(tree, null, 2));
    console.log(`  Written to ${outputPath}`);

    const proposal: ProposalJson = {
        epochId, generatedAt: tree.generatedAt, root: tree.root,
        totalDistributed: tree.totalDistributed, leafCount: tree.leafCount,
        chain, chainId: chainConfig.chainId,
        distributorAddress: chainConfig.distributorAddress,
        calldata: '',  // TODO (#73): ABI-encode setMerkleRoot(root, totalDistributed)
        pipelineVersion,
    };
    if (!proposal.calldata) {
        console.warn('Warning: calldata is empty — proposal.json written as incomplete artifact (calldata pending #73)');
    }
    fs.writeFileSync(path.join(epochDir, 'proposal.json'), JSON.stringify(proposal, null, 2));
    console.log(`  Proposal written to ${path.join(epochDir, 'proposal.json')}`);

    console.log('Updating manifest ...');
    appendManifest(chainDir, {
        epochId,
        generatedAt: tree.generatedAt,
        root: tree.root,
        totalDistributed: tree.totalDistributed,
        leafCount: tree.leafCount,
    });
    console.log(`  Appended to ${path.join(chainDir, 'epochs.json')}`);
    console.log('\nDone.\n');
}

main().catch(e => {
    if (e instanceof ConfigError) { console.error(`Error: ${e.message}`); process.exit(1); }
    throw e;
});
