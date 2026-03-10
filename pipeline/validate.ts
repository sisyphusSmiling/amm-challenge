#!/usr/bin/env ts-node
import * as fs from 'fs';
import * as path from 'path';
import { TreeJson } from '../src/lib/tree';
import { validateTreeJson } from '../src/lib/validate';
import {
    loadConfig, ConfigError, crossCheckRoot, crossCheckProposal,
    ProposalJson, parsePipelineArgs, loadChainContext, parseJsonFile, loadPreviousTree,
} from './lib';

async function main (): Promise<void> {
    const { chain, epochId, explicitPrevious } = parsePipelineArgs(
        process.argv.slice(2), process.env,
        { usage: 'validate.ts <chain> <epoch-id> [--previous <epoch-id>]', requireEpochId: true, epochIdFromArg: true },
    );

    const config = loadConfig();
    const { chainDir } = loadChainContext(config, chain);

    console.log('\n=== Sway Distribution Pipeline: Validate ===');
    console.log(`  chain:  ${chain}`);
    console.log(`  epoch:  ${epochId}`);

    const epochDir = path.join(chainDir, epochId);
    const treePath = path.join(epochDir, 'tree.json');
    const distPath = path.join(epochDir, 'distribution.json');
    const proposalPath = path.join(epochDir, 'proposal.json');

    if (!fs.existsSync(treePath)) {
        console.error(`Error: tree.json not found at ${treePath}`);
        process.exit(1);
    }

    if (!fs.existsSync(distPath)) {
        console.error(`Error: distribution.json not found at ${distPath}`);
        process.exit(1);
    }

    const tree = parseJsonFile<TreeJson>(treePath, 'tree.json');
    if (typeof tree.root !== 'string' || !tree.root) {
        console.error('Error: tree.json is missing required field "root"');
        process.exit(1);
    }
    if (tree.totalDistributed === undefined) {
        console.error('Error: tree.json is missing required field "totalDistributed"');
        process.exit(1);
    }
    if (typeof tree.leafCount !== 'number') {
        console.error('Error: tree.json is missing required field "leafCount"');
        process.exit(1);
    }

    let proposal: ProposalJson | undefined;
    if (fs.existsSync(proposalPath)) {
        proposal = parseJsonFile<ProposalJson>(proposalPath, 'proposal.json');
        if (typeof proposal.root !== 'string' || !proposal.root) {
            console.error('Error: proposal.json is missing required field "root"');
            process.exit(1);
        }
        if (typeof proposal.epochId !== 'string' || !proposal.epochId) {
            console.error('Error: proposal.json is missing required field "epochId"');
            process.exit(1);
        }
        if (proposal.totalDistributed === undefined) {
            console.error('Error: proposal.json is missing required field "totalDistributed"');
            process.exit(1);
        }
    } else {
        console.log('  Warning: proposal.json not found — skipping proposal consistency check');
    }

    const previousTree = loadPreviousTree(chainDir, explicitPrevious);

    // Collect ALL results — never exit early on individual failures
    const results = [];

    // a. Cross-check root vs distribution.json
    results.push(crossCheckRoot(tree, distPath));

    // b. Cross-check proposal.json consistency
    if (proposal) {
        results.push(crossCheckProposal(tree, proposal));
    }

    // d. Full tree validation (includes cross-epoch monotonicity if previousTree provided)
    results.push(...validateTreeJson(tree, previousTree));

    // Print results
    console.log('');
    for (const r of results) {
        const tag = r.passed ? '[PASS]' : '[FAIL]';
        console.log(`  ${tag} ${r.rule}: ${r.message}`);
    }

    const total = results.length;
    const failed = results.filter(r => !r.passed).length;

    if (failed === 0) {
        console.log(`\n✓ All ${total} checks passed.`);
        process.exit(0);
    } else {
        console.log(`\n✗ ${failed}/${total} checks failed.`);
        process.exit(1);
    }
}

main().catch(e => {
    if (e instanceof ConfigError) { console.error(`Error: ${e.message}`); process.exit(1); }
    throw e;
});

