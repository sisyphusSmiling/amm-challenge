import * as fs from 'fs';
import * as path from 'path';
import { TreeJson } from '../src/lib/tree';
import { validateTreeJson } from '../src/lib/validate';
import {
    EPOCH_RE, loadConfig, ConfigError, crossCheckRoot, crossCheckProposal,
    ProposalJson, readManifest,
} from './lib';

// readManifest imported per spec; available for future context use

function parseArgs (): { chain: string; epochId: string; explicitPrevious?: string } {
    const args = process.argv.slice(2);

    const chain = args[0] && !args[0].startsWith('--') ? args[0] : process.env['PIPELINE_CHAIN'];
    const epochId = args[1] && !args[1].startsWith('--') ? args[1] : process.env['PIPELINE_EPOCH'];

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
    } else if (process.env['PIPELINE_PREVIOUS_EPOCH']) {
        explicitPrevious = process.env['PIPELINE_PREVIOUS_EPOCH'];
    }

    if (explicitPrevious !== undefined && !EPOCH_RE.test(explicitPrevious)) {
        console.error(`Error: invalid previous epoch-id '${explicitPrevious}'. Must match epoch-NN format`);
        process.exit(1);
    }

    return { chain, epochId, explicitPrevious };
}

async function main (): Promise<void> {
    const { chain, epochId, explicitPrevious } = parseArgs();

    const config = loadConfig();

    if (!config.chains[chain]) {
        const available = Object.keys(config.chains).join(', ');
        console.error(`Error: unknown chain '${chain}'. Available: ${available}`);
        process.exit(1);
    }

    console.log(`\n=== Sway Distribution Pipeline: Validate ===`);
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

    const tree = JSON.parse(fs.readFileSync(treePath, 'utf-8')) as TreeJson;

    let proposal: ProposalJson | undefined;
    if (fs.existsSync(proposalPath)) {
        proposal = JSON.parse(fs.readFileSync(proposalPath, 'utf-8')) as ProposalJson;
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
        previousTree = JSON.parse(fs.readFileSync(prevTreePath, 'utf-8')) as TreeJson;
    }

    // Collect ALL results — never exit early on individual failures
    const results = [];

    // a. Cross-check root vs distribution.json
    results.push(crossCheckRoot(tree, distPath));

    // b. Cross-check proposal.json consistency
    if (proposal) {
        results.push(crossCheckProposal(tree, proposal, epochId));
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

// Suppress unused import warning — readManifest is imported per spec
void readManifest;
