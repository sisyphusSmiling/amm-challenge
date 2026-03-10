#!/usr/bin/env ts-node
// Usage: ts-node --project tsconfig.pipeline.json pipeline/generate.ts <chain> <epoch-id|--next> [--previous <epoch-id>]

import * as fs from 'fs';
import * as path from 'path';
import { generateTreeJson, loadDistributionInput, TreeJson } from '../src/lib/tree';
import { validateTreeJson, ValidationResult } from '../src/lib/validate';
import { version as pipelineVersion } from '../package.json';
import {
    EPOCH_RE,
    EpochMetadata,
    readManifest, appendManifest,
    nextEpochId, previousEpochId,
    loadConfig, ConfigError, ProposalJson,
    parsePipelineArgs, loadChainContext, loadPreviousTree,
} from './lib';

async function main (): Promise<void> {
    const argv = process.argv.slice(2);
    const { chain, explicitPrevious } = parsePipelineArgs(argv, process.env, {
        usage: 'generate.ts <chain> <epoch-id|--next> [--previous <epoch-id>]',
    });

    const config = loadConfig();
    const { chainConfig, chainDir } = loadChainContext(config, chain);

    const manifest: EpochMetadata[] = readManifest(chainDir);

    const useNext = argv.includes('--next') || process.env.PIPELINE_NEXT === '1';
    let rawEpochId: string | undefined;
    if (!useNext) {
        rawEpochId = (argv[1] !== '--next' ? argv[1] : undefined) ?? process.env.PIPELINE_EPOCH;
        if (!rawEpochId) throw new ConfigError('epoch-id is required, or pass --next to auto-detect from manifest');
        if (!EPOCH_RE.test(rawEpochId)) throw new ConfigError(`invalid epoch id '${rawEpochId}' — must match epoch-NN`);
    }
    const epochId  = useNext ? nextEpochId(manifest) : rawEpochId!;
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

    const previousTree: TreeJson | undefined = loadPreviousTree(chainDir, prevEpoch);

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
