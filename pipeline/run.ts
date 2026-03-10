#!/usr/bin/env ts-node
// Usage: ts-node --project tsconfig.pipeline.json pipeline/run.ts <chain> [--previous <epoch-id>]

import * as fs from 'fs';
import * as path from 'path';
import { generateTreeJson, loadDistributionInput, TreeJson } from '../src/lib/tree';
import { validateTreeJson } from '../src/lib/validate';
import { version as pipelineVersion } from '../package.json';
import {
    EPOCH_RE, loadConfig, ConfigError, ProposalJson,
    readManifest, appendManifest, nextEpochId, previousEpochId, crossCheckRoot, crossCheckProposal,
} from './lib';

function parseArgs (): { chain: string; epochId?: string; explicitPrevious?: string } {
    const args = process.argv.slice(2);

    const chain = args[0] ?? process.env.PIPELINE_CHAIN;
    if (!chain) {
        console.error('Usage: run.ts <chain> [--previous <epoch-id>]');
        console.error('  Env vars: PIPELINE_CHAIN, PIPELINE_EPOCH, PIPELINE_PREVIOUS_EPOCH');
        process.exit(1);
    }

    const epochId = process.env.PIPELINE_EPOCH;
    if (epochId !== undefined && !EPOCH_RE.test(epochId)) {
        console.error(`Error: invalid PIPELINE_EPOCH '${epochId}' — must match epoch-NN (e.g. epoch-01)`);
        process.exit(1);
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

    return { chain, epochId, explicitPrevious };
}

async function main (): Promise<void> {
    const { chain, epochId: epochOverride, explicitPrevious } = parseArgs();

    let config;
    try {
        config = loadConfig();
    } catch (e) {
        if (e instanceof ConfigError) {
            console.error('Error: ' + e.message);
            process.exit(1);
        }
        throw e;
    }

    const chainConfig = config.chains[chain];
    if (!chainConfig) {
        const available = Object.keys(config.chains).join(', ');
        console.error(`Error: unknown chain '${chain}'. Available: ${available}`);
        process.exit(1);
    }

    if (!chainConfig.distributorAddress) {
        console.error(`Error: chain config '${chain}' is missing required field 'distributorAddress'`);
        process.exit(1);
    }

    const chainDir = path.resolve(process.cwd(), 'distributions', chain);
    const manifest = readManifest(chainDir);
    const epochId  = epochOverride ?? nextEpochId(manifest);
    const prevEpoch = explicitPrevious ?? previousEpochId(manifest);

    console.log('\n=== Sway Distribution Pipeline: Run ===');
    console.log(`Chain:      ${chain} (id: ${chainConfig.chainId})`);
    console.log(`Epoch:      ${epochId}`);
    if (prevEpoch) console.log(`Previous:   ${prevEpoch}`);
    console.log(`RPC URL:    ${chainConfig.rpcUrl}`);
    console.log(`Backing:    ${config.backingRatio}:1 (SWAY:USDC)`);
    console.log('');

    const epochDir  = path.join(chainDir, epochId);
    const distPath  = path.join(epochDir, 'distribution.json');
    const treePath  = path.join(epochDir, 'tree.json');

    if (!fs.existsSync(distPath)) {
        console.error(`Error: distribution.json not found at ${distPath}`);
        process.exit(1);
    }

    if (fs.existsSync(treePath)) {
        console.error(`Error: tree.json already exists at ${treePath}`);
        console.error('  Delete it manually to regenerate, or use a different epoch.');
        process.exit(1);
    }

    console.log('Loading distribution...');
    const values = loadDistributionInput(distPath);
    console.log(`  ${values.length} entries loaded`);

    console.log('Generating Merkle tree...');
    const tree = generateTreeJson(values);
    console.log(`  Root:   ${tree.root}`);
    console.log(`  Total:  ${tree.totalDistributed}`);
    console.log(`  Leaves: ${tree.leafCount}`);

    const crossCheck = crossCheckRoot(tree, distPath);
    const crossStatus = crossCheck.passed ? 'PASS' : 'FAIL';
    console.log(`  [${crossStatus}] ${crossCheck.rule}: ${crossCheck.message}`);
    if (!crossCheck.passed) {
        console.error('\nCross-check failed — aborting. No files written.');
        process.exit(1);
    }

    let previousTree: TreeJson | undefined;
    if (prevEpoch) {
        const prevTreePath = path.join(chainDir, prevEpoch, 'tree.json');
        if (!fs.existsSync(prevTreePath)) {
            console.error(`Error: previous tree.json not found at ${prevTreePath}`);
            process.exit(1);
        }
        try {
            previousTree = JSON.parse(fs.readFileSync(prevTreePath, 'utf-8')) as TreeJson;
        } catch (e) {
            if (e instanceof SyntaxError) {
                console.error(`Error: previous tree.json at ${prevTreePath} is not valid JSON`);
                process.exit(1);
            }
            throw e;
        }
    }

    console.log('\nValidating tree...');
    const results = validateTreeJson(tree, previousTree);
    let failureCount = 0;
    for (const result of results) {
        const status = result.passed ? 'PASS' : 'FAIL';
        console.log(`  [${status}] ${result.rule}: ${result.message}`);
        if (!result.passed) failureCount++;
    }
    if (failureCount > 0) {
        console.error('\nValidation failed — aborting. No files written.');
        process.exit(1);
    }

    const proposal: ProposalJson = {
        epochId, generatedAt: tree.generatedAt, root: tree.root,
        totalDistributed: tree.totalDistributed, leafCount: tree.leafCount,
        chain, chainId: chainConfig.chainId,
        distributorAddress: chainConfig.distributorAddress,
        calldata: '',  // TODO (#73): ABI-encode setMerkleRoot(root, totalDistributed)
        pipelineVersion,
    };

    const proposalCheck = crossCheckProposal(tree, proposal);
    const proposalStatus = proposalCheck.passed ? 'PASS' : 'FAIL';
    console.log(`\n  [${proposalStatus}] ${proposalCheck.rule}: ${proposalCheck.message}`);
    if (!proposalCheck.passed) {
        console.error('\nError: proposal consistency check failed — no files written.');
        process.exit(1);
    }

    console.log('\nWriting artifacts...');
    fs.mkdirSync(epochDir, { recursive: true });

    fs.writeFileSync(treePath, JSON.stringify(tree, null, 2));
    console.log(`  Written: ${treePath}`);

    const proposalPath = path.join(epochDir, 'proposal.json');
    fs.writeFileSync(proposalPath, JSON.stringify(proposal, null, 2));
    console.log(`  Written: ${proposalPath}`);

    appendManifest(chainDir, {
        epochId,
        generatedAt: tree.generatedAt,
        root: tree.root,
        totalDistributed: tree.totalDistributed,
        leafCount: tree.leafCount,
    });
    console.log(`  Manifest updated: ${path.join(chainDir, 'epochs.json')}`);

    console.log('\nDone.\n  Use pipeline:propose (after signing infra lands) to submit to chain.');
}

main().catch(e => {
    if (e instanceof ConfigError) { console.error(`Error: ${e.message}`); process.exit(1); }
    throw e;
});
