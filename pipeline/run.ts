#!/usr/bin/env ts-node
// Usage: ts-node --project tsconfig.pipeline.json pipeline/run.ts <chain> [--previous <epoch-id>]

import * as fs from 'fs';
import * as path from 'path';
import { generateTreeJson, loadDistributionInput, TreeJson } from '../src/lib/tree';
import { validateTreeJson } from '../src/lib/validate';
import { version as pipelineVersion } from '../package.json';
import {
    loadConfig, ConfigError, ProposalJson,
    readManifest, appendManifest, nextEpochId, previousEpochId, crossCheckRoot, crossCheckProposal,
    parsePipelineArgs, loadChainContext, loadPreviousTree,
} from './lib';

async function main (): Promise<void> {
    const { chain, epochId: epochOverride, explicitPrevious } = parsePipelineArgs(
        process.argv.slice(2), process.env,
        { usage: 'run.ts <chain> [--previous <epoch-id>]' },
    );

    const config = loadConfig();
    const { chainConfig, chainDir } = loadChainContext(config, chain);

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

    const previousTree: TreeJson | undefined = loadPreviousTree(chainDir, prevEpoch);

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
