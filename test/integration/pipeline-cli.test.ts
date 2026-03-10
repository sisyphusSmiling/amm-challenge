import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { expect } from 'chai';
import { ProposalJson } from '../../pipeline/lib';
import { TreeJson } from '../../src/lib/tree';

const WORKTREE_ROOT = path.resolve(__dirname, '../..');
const CHAIN = 'testchain';

// ─── Helpers ────────────────────────────────────────────────────────────────

function writePipelineConfig (dir: string, chain = CHAIN): void {
    const config = {
        backingRatio: 1.0,
        chains: {
            [chain]: {
                chainId: 31337,
                rpcUrl: 'http://localhost:8545',
                distributorAddress: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
                tokenAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
            },
        },
    };
    fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(config, null, 2));
}

function writeDistribution (epochDir: string, amounts?: [string, string][]): void {
    fs.mkdirSync(epochDir, { recursive: true });
    const dist = amounts
        ? amounts.map(([address, cumulativeAmount]) => ({ address, cumulativeAmount }))
        : [
            { address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', cumulativeAmount: '1000' },
            { address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', cumulativeAmount: '2000' },
        ];
    fs.writeFileSync(path.join(epochDir, 'distribution.json'), JSON.stringify(dist, null, 2));
}

function createProjectDir (): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sway-pipe-'));
    for (const item of [
        'node_modules',
        'pipeline',
        'src',
        'tsconfig.json',
        'tsconfig.pipeline.json',
        'package.json',
    ]) {
        fs.symlinkSync(path.join(WORKTREE_ROOT, item), path.join(dir, item));
    }
    writePipelineConfig(dir, CHAIN);
    return dir;
}

function runCli (
    script: string,
    args: string[],
    cwd: string,
    env?: Record<string, string | undefined>,
): { status: number | null; stdout: string; stderr: string } {
    const result = spawnSync(
        'npx',
        ['ts-node', '--project', 'tsconfig.pipeline.json', script, ...args],
        {
            cwd,
            env: { ...process.env, ...env },
            encoding: 'utf-8',
            timeout: 20000,
        },
    );
    return {
        status: result.status,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
    };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('Pipeline CLI integration', function () {
    this.timeout(120000);

    let projectDir: string;

    beforeEach(function () {
        projectDir = createProjectDir();
    });

    afterEach(function () {
        if (projectDir) {
            fs.rmSync(projectDir, { recursive: true, force: true });
        }
    });

    // 1. proposal.json fields
    it('proposal.json fields', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstdout: ${run.stdout}\nstderr: ${run.stderr}`).to.equal(0);

        const tree: TreeJson = JSON.parse(
            fs.readFileSync(path.join(epochDir, 'tree.json'), 'utf-8'),
        );
        const proposal: ProposalJson = JSON.parse(
            fs.readFileSync(path.join(epochDir, 'proposal.json'), 'utf-8'),
        );

        expect(proposal.epochId).to.equal('epoch-01');
        expect(proposal.root).to.equal(tree.root);
        expect(proposal.totalDistributed).to.equal(tree.totalDistributed);
        expect(proposal.leafCount).to.equal(tree.leafCount);
        expect(proposal.generatedAt).to.equal(tree.generatedAt);
        expect(proposal.calldata).to.equal('');
        expect(proposal.pipelineVersion).to.be.a('string').and.have.length.greaterThan(0);
        expect(proposal.chain).to.equal(CHAIN);
        expect(proposal.chainId).to.equal(31337);
    });

    // 2. validate — all pass
    it('validate — all pass', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstderr: ${run.stderr}`).to.equal(0);

        const validate = runCli('pipeline/validate.ts', [CHAIN, 'epoch-01'], projectDir);
        expect(
            validate.status,
            `validate failed:\nstdout: ${validate.stdout}\nstderr: ${validate.stderr}`,
        ).to.equal(0);

        expect(validate.stdout).to.include('✓ All');
        const lines = validate.stdout
            .split('\n')
            .filter((l) => l.includes('[PASS]') || l.includes('[FAIL]'));
        expect(lines.length).to.be.greaterThan(0);
        for (const line of lines) {
            expect(line).to.include('[PASS]');
            expect(line).to.not.include('[FAIL]');
        }
    });

    // 3. validate — distribution-cross-check fail
    it('validate — distribution-cross-check fail', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstderr: ${run.stderr}`).to.equal(0);

        // Mutate distribution.json — change one cumulativeAmount
        const distPath = path.join(epochDir, 'distribution.json');
        const dist: Array<{ address: string; cumulativeAmount: string }> = JSON.parse(
            fs.readFileSync(distPath, 'utf-8'),
        );
        dist[0]!.cumulativeAmount = '9999999';
        fs.writeFileSync(distPath, JSON.stringify(dist, null, 2));

        const validate = runCli('pipeline/validate.ts', [CHAIN, 'epoch-01'], projectDir);
        expect(validate.status).to.equal(1);
        expect(validate.stdout).to.include('[FAIL] distribution-cross-check');
        expect(validate.stdout).to.include('root');
        expect(validate.stdout).to.include('totalDistributed');
    });

    // 4. validate — proposal-consistency fail
    it('validate — proposal-consistency fail', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstderr: ${run.stderr}`).to.equal(0);

        const proposalPath = path.join(epochDir, 'proposal.json');
        const proposal: ProposalJson = JSON.parse(fs.readFileSync(proposalPath, 'utf-8'));
        proposal.root = '0xdeadbeef';
        fs.writeFileSync(proposalPath, JSON.stringify(proposal, null, 2));

        const validate = runCli('pipeline/validate.ts', [CHAIN, 'epoch-01'], projectDir);
        expect(validate.status).to.equal(1);
        expect(validate.stdout).to.include('[FAIL] proposal-consistency');
    });

    // 5. validate — with --previous flag
    it('validate — with --previous flag', function () {
        const chainDir = path.join(projectDir, 'distributions', CHAIN);

        // epoch-01
        writeDistribution(path.join(chainDir, 'epoch-01'), [
            ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '1000'],
            ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '2000'],
        ]);
        const run1 = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run1.status, `run epoch-01 failed:\nstderr: ${run1.stderr}`).to.equal(0);

        // epoch-02 with higher cumulative amounts (monotonicity requirement)
        writeDistribution(path.join(chainDir, 'epoch-02'), [
            ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '1500'],
            ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '2500'],
        ]);
        const run2 = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run2.status, `run epoch-02 failed:\nstderr: ${run2.stderr}`).to.equal(0);

        const validate = runCli(
            'pipeline/validate.ts',
            [CHAIN, 'epoch-02', '--previous', 'epoch-01'],
            projectDir,
        );
        expect(
            validate.status,
            `validate failed:\nstdout: ${validate.stdout}\nstderr: ${validate.stderr}`,
        ).to.equal(0);
        expect(validate.stdout).to.include('✓ All');
    });

    // 6. validate — missing tree.json
    it('validate — missing tree.json', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir); // write distribution.json but NOT tree.json

        const validate = runCli('pipeline/validate.ts', [CHAIN, 'epoch-01'], projectDir);
        expect(validate.status).to.equal(1);
        expect(validate.stderr).to.include('tree.json not found');
        // No stack trace — stack frames look like "    at Object.<anonymous>" (with parens or colon-number suffix)
        expect(validate.stderr).to.not.match(/^\s+at \S+.*\(.*\)/m);
    });

    // 7. validate — missing distribution.json
    it('validate — missing distribution.json', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');

        // First run to create a valid tree.json, then delete distribution.json
        writeDistribution(epochDir);
        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstderr: ${run.stderr}`).to.equal(0);

        // Remove distribution.json, leaving only tree.json (and proposal.json)
        fs.unlinkSync(path.join(epochDir, 'distribution.json'));

        const validate = runCli('pipeline/validate.ts', [CHAIN, 'epoch-01'], projectDir);
        expect(validate.status).to.equal(1);
        expect(validate.stderr).to.include('distribution.json not found');
    });

    // 8. run — full pipeline
    it('run — full pipeline', function () {
        const chainDir = path.join(projectDir, 'distributions', CHAIN);
        const epochDir = path.join(chainDir, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstdout: ${run.stdout}\nstderr: ${run.stderr}`).to.equal(0);

        expect(fs.existsSync(path.join(epochDir, 'tree.json'))).to.be.true;
        expect(fs.existsSync(path.join(epochDir, 'proposal.json'))).to.be.true;

        const epochsPath = path.join(chainDir, 'epochs.json');
        expect(fs.existsSync(epochsPath)).to.be.true;

        const epochs: Array<{ epochId: string }> = JSON.parse(
            fs.readFileSync(epochsPath, 'utf-8'),
        );
        expect(epochs).to.have.length(1);
        expect(epochs[0]!.epochId).to.equal('epoch-01');
    });

    // 9. run — PIPELINE_EPOCH override
    it('run — PIPELINE_EPOCH override', function () {
        const chainDir = path.join(projectDir, 'distributions', CHAIN);

        // First run generates epoch-01 via auto-detection
        writeDistribution(path.join(chainDir, 'epoch-01'));
        const run1 = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run1.status, `run epoch-01 failed:\nstderr: ${run1.stderr}`).to.equal(0);

        // Write distribution.json for epoch-03, use PIPELINE_EPOCH to skip epoch-02
        writeDistribution(path.join(chainDir, 'epoch-03'));
        const run2 = runCli('pipeline/run.ts', [CHAIN], projectDir, {
            PIPELINE_EPOCH: 'epoch-03',
        });
        expect(
            run2.status,
            `run epoch-03 failed:\nstdout: ${run2.stdout}\nstderr: ${run2.stderr}`,
        ).to.equal(0);

        expect(fs.existsSync(path.join(chainDir, 'epoch-03', 'tree.json'))).to.be.true;
    });

    // 10. run — double run protection
    it('run — double run protection', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run1 = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run1.status, `first run failed:\nstderr: ${run1.stderr}`).to.equal(0);

        // Force epoch-01 again via PIPELINE_EPOCH — tree.json already exists, should fail
        const run2 = runCli('pipeline/run.ts', [CHAIN], projectDir, { PIPELINE_EPOCH: 'epoch-01' });
        expect(run2.status).to.equal(1);
        expect(run2.stderr).to.include('already exists');
    });

    // 11. run — proposal consistency post-write
    it('run — proposal consistency post-write', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status, `run failed:\nstderr: ${run.stderr}`).to.equal(0);

        const tree: TreeJson = JSON.parse(
            fs.readFileSync(path.join(epochDir, 'tree.json'), 'utf-8'),
        );
        const proposal: ProposalJson = JSON.parse(
            fs.readFileSync(path.join(epochDir, 'proposal.json'), 'utf-8'),
        );

        expect(proposal.epochId).to.equal('epoch-01');
        expect(proposal.root).to.equal(tree.root);
        expect(proposal.totalDistributed).to.equal(tree.totalDistributed);
        expect(proposal.leafCount).to.equal(tree.leafCount);
        expect(proposal.generatedAt).to.equal(tree.generatedAt);
    });

    // 12. validate — malformed tree.json
    it('validate — malformed tree.json exits non-zero with Error in stderr', function () {
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        fs.mkdirSync(epochDir, { recursive: true });
        fs.writeFileSync(path.join(epochDir, 'tree.json'), 'not valid json {{');
        fs.writeFileSync(path.join(epochDir, 'distribution.json'), '[]');

        const validate = runCli('pipeline/validate.ts', [CHAIN, 'epoch-01'], projectDir);
        expect(validate.status).to.equal(1);
        expect(validate.stderr).to.include('Error:');
        expect(validate.stderr).to.not.match(/^\s+at \S+.*\(.*\)/m);
    });

    // 13. run — invalid chain name
    it('run — invalid chain name exits non-zero with Error in stderr', function () {
        const run = runCli('pipeline/run.ts', ['nonexistent-chain'], projectDir);
        expect(run.status).to.equal(1);
        expect(run.stderr).to.include('Error:');
    });

    // 14. run — missing distributorAddress in config
    it('run — missing distributorAddress in config exits non-zero with Error in stderr', function () {
        const badConfig = {
            backingRatio: 1.0,
            chains: {
                [CHAIN]: {
                    chainId: 31337,
                    rpcUrl: 'http://localhost:8545',
                    tokenAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
                },
            },
        };
        fs.writeFileSync(
            path.join(projectDir, 'pipeline.config.json'),
            JSON.stringify(badConfig, null, 2),
        );
        const epochDir = path.join(projectDir, 'distributions', CHAIN, 'epoch-01');
        writeDistribution(epochDir);

        const run = runCli('pipeline/run.ts', [CHAIN], projectDir);
        expect(run.status).to.equal(1);
        expect(run.stderr).to.include('Error:');
    });
});
