#!/usr/bin/env ts-node
import * as fs from 'fs';
import * as path from 'path';
import { TreeJson } from '../src/lib/tree';
import { validateTreeJson } from '../src/lib/validate';
import {
    EPOCH_RE, loadConfig, ConfigError, crossCheckRoot, crossCheckProposal,
    ProposalJson,
} from './lib';

function parseArgs (): { chain: string; epochId: string; explicitPrevious?: string } {
    const args = process.argv.slice(2);

    const chain = args[0] ?? process.env.PIPELINE_CHAIN;
    const epochId = args[1] ?? process.env.PIPELINE_EPOCH;

    if (!chain) {
        console.error('Usage: validate.ts <chain> <epoch-id> [--previous <epoch-id>]');
        process.exit(1);
    }

    if (!epochId) {
        console.error('Error: epoch-id is required (argument or PIPELINE_EPOCH env)');
        console.error('Usage: validate.ts <chain> <epoch-id> [--previous <epoch-id>]');
        process.exit(1);
    }

    if (!EPOCH_RE.test(epochId)) {
        console.error(`Error: invalid epoch-id '${epochId}'. Must match epoch-NN format`);
        process.exit(1);
    }

    // Parse --previous flag
    let explicitPrevious: string | undefined;
    const prevFlagIdx = args.indexOf('--previous');
    if (prevFlagIdx !== -1) {
        explicitPrevious = args[prevFlagIdx + 1];
    } else if (process.env.PIPELINE_PREVIOUS_EPOCH) {
        explicitPrevious = process.env.PIPELINE_PREVIOUS_EPOCH;
    }

    if (explicitPrevious !== undefined && !EPOCH_RE.test(explicitPrevious)) {
        console.error(`Error: invalid previous epoch-id '${explicitPrevious}'. Must match epoch-NN format`);
        process.exit(1);
    }

    return { chain, epochId, explicitPrevious };
}

async function main (): Promise<void> {
    const { chain, epochId, explicitPrevious } = parseArgs();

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

    if (!config.chains[chain]) {
        const available = Object.keys(config.chains).join(', ');
        console.error(`Error: unknown chain '${chain}'. Available: ${available}`);
        process.exit(1);
    }

    console.log('\n=== Sway Distribution Pipeline: Validate ===');
    console.log(`  chain:  ${chain}`);
    console.log(`  epoch:  ${epochId}`);

    const chainDir = path.resolve(process.cwd(), 'distributions', chain);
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

    let tree: TreeJson;
    try {
        tree = JSON.parse(fs.readFileSync(treePath, 'utf-8')) as TreeJson;
    } catch (e) {
        if (e instanceof SyntaxError) {
            console.error(`Error: tree.json at ${treePath} is not valid JSON`);
            process.exit(1);
        }
        throw e;
    }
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
        try {
            proposal = JSON.parse(fs.readFileSync(proposalPath, 'utf-8')) as ProposalJson;
        } catch (e) {
            if (e instanceof SyntaxError) {
                console.error(`Error: proposal.json at ${proposalPath} is not valid JSON`);
                process.exit(1);
            }
            throw e;
        }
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

    // Load previous tree if requested
    let previousTree: TreeJson | undefined;
    if (explicitPrevious !== undefined) {
        const prevTreePath = path.join(chainDir, explicitPrevious, 'tree.json');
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


