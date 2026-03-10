import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expect } from 'chai';
import {
    epochNum, formatEpochId, nextEpochId, previousEpochId,
    readManifest, appendManifest, EPOCH_RE,
    EpochMetadata,
    ConfigError, loadConfig, crossCheckRoot, crossCheckProposal, ProposalJson,
    parseJsonFile, loadChainContext, loadPreviousTree, parsePreviousArg, parsePipelineArgs,
    PipelineConfig, ChainConfig,
} from '../../../pipeline/lib';
import { generateTreeJson, TreeJson } from '../../../src/lib/tree';

const tmpDirs: string[] = [];

afterEach(() => {
    while (tmpDirs.length) {
        const d = tmpDirs.pop()!;
        fs.rmSync(d, { recursive: true, force: true });
    }
});

function tempDir (): string {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sway-test-'));
    tmpDirs.push(d);
    return d;
}

function makeEntry (epochId: string): EpochMetadata {
    return { epochId, generatedAt: '2026-01-01T00:00:00.000Z', root: '0xabc', totalDistributed: '100', leafCount: 1 };
}

describe('Pipeline lib', () => {

    describe('EPOCH_RE', () => {
        it('accepts epoch-01', () => expect(EPOCH_RE.test('epoch-01')).to.be.true);
        it('accepts epoch-99', () => expect(EPOCH_RE.test('epoch-99')).to.be.true);
        it('accepts epoch-100', () => expect(EPOCH_RE.test('epoch-100')).to.be.true);
        it('rejects epoch-1 (single digit)', () => expect(EPOCH_RE.test('epoch-1')).to.be.false);
        it('rejects epoch- (no digits)', () => expect(EPOCH_RE.test('epoch-')).to.be.false);
        it('rejects test-001 (wrong prefix)', () => expect(EPOCH_RE.test('test-001')).to.be.false);
    });

    describe('epochNum', () => {
        it('parses epoch-01 → 1',   () => expect(epochNum('epoch-01')).to.equal(1));
        it('parses epoch-12 → 12',  () => expect(epochNum('epoch-12')).to.equal(12));
        it('parses epoch-100 → 100', () => expect(epochNum('epoch-100')).to.equal(100));
        it('throws on invalid id',  () => expect(() => epochNum('invalid')).to.throw());
    });

    describe('formatEpochId', () => {
        it('formats 1 → epoch-01',   () => expect(formatEpochId(1)).to.equal('epoch-01'));
        it('formats 9 → epoch-09',   () => expect(formatEpochId(9)).to.equal('epoch-09'));
        it('formats 10 → epoch-10',  () => expect(formatEpochId(10)).to.equal('epoch-10'));
        it('formats 100 → epoch-100', () => expect(formatEpochId(100)).to.equal('epoch-100'));
        it('throws on 0',            () => expect(() => formatEpochId(0)).to.throw());
        it('throws on Infinity',     () => expect(() => formatEpochId(Infinity)).to.throw());
        it('throws on NaN',          () => expect(() => formatEpochId(NaN)).to.throw());
        it('throws on 1.5 (float)',  () => expect(() => formatEpochId(1.5)).to.throw());
        it('throws on -0.5 (negative float)', () => expect(() => formatEpochId(-0.5)).to.throw());
    });

    describe('nextEpochId', () => {
        it('returns epoch-01 for empty manifest', () => {
            expect(nextEpochId([])).to.equal('epoch-01');
        });
        it('returns epoch-02 after [epoch-01]', () => {
            expect(nextEpochId([makeEntry('epoch-01')])).to.equal('epoch-02');
        });
        it('returns epoch-10 after [epoch-08, epoch-09]', () => {
            expect(nextEpochId([makeEntry('epoch-08'), makeEntry('epoch-09')])).to.equal('epoch-10');
        });
        it('returns epoch-100 after [epoch-99]', () => {
            expect(nextEpochId([makeEntry('epoch-99')])).to.equal('epoch-100');
        });
    });

    describe('previousEpochId', () => {
        it('returns undefined for empty manifest', () => {
            expect(previousEpochId([])).to.be.undefined;
        });
        it('returns the only entry for a single-entry manifest', () => {
            expect(previousEpochId([makeEntry('epoch-01')])).to.equal('epoch-01');
        });
        it('returns the last entry for a multi-entry manifest', () => {
            expect(previousEpochId([makeEntry('epoch-01'), makeEntry('epoch-02')])).to.equal('epoch-02');
        });
    });

    describe('readManifest', () => {
        it('returns [] when file does not exist', () => {
            const dir = tempDir();
            expect(readManifest(dir)).to.deep.equal([]);
        });

        it('reads and parses an existing manifest', () => {
            const dir = tempDir();
            const entry = makeEntry('epoch-01');
            fs.writeFileSync(path.join(dir, 'epochs.json'), JSON.stringify([entry], null, 2));
            expect(readManifest(dir)).to.deep.equal([entry]);
        });

        it('throws on malformed epochs.json', () => {
            const dir = tempDir();
            fs.writeFileSync(path.join(dir, 'epochs.json'), 'not valid json {{ }}');
            expect(() => readManifest(dir)).to.throw();
        });

        it('throws on non-array JSON (object)', () => {
            const dir = tempDir();
            fs.writeFileSync(path.join(dir, 'epochs.json'), '{}');
            expect(() => readManifest(dir)).to.throw();
        });
        it('throws on non-array JSON (null)', () => {
            const dir = tempDir();
            fs.writeFileSync(path.join(dir, 'epochs.json'), 'null');
            expect(() => readManifest(dir)).to.throw();
        });
        it('throws on non-array JSON (number)', () => {
            const dir = tempDir();
            fs.writeFileSync(path.join(dir, 'epochs.json'), '42');
            expect(() => readManifest(dir)).to.throw();
        });
    });

    describe('appendManifest', () => {
        it('creates epochs.json when it does not exist', () => {
            const dir = tempDir();
            appendManifest(dir, makeEntry('epoch-01'));
            const result = readManifest(dir);
            expect(result).to.have.length(1);
            expect(result[0]).to.deep.equal(makeEntry('epoch-01'));
        });

        it('creates chainDir when it does not exist', () => {
            const base = tempDir();
            const nested = path.join(base, 'new-chain');
            appendManifest(nested, makeEntry('epoch-01'));
            expect(fs.existsSync(path.join(nested, 'epochs.json'))).to.be.true;
        });

        it('appends to an existing manifest', () => {
            const dir = tempDir();
            appendManifest(dir, makeEntry('epoch-01'));
            appendManifest(dir, makeEntry('epoch-02'));
            const result = readManifest(dir);
            expect(result).to.have.length(2);
            expect(result[0]?.epochId).to.equal('epoch-01');
            expect(result[1]?.epochId).to.equal('epoch-02');
        });

        it('round-trips: nextEpochId after append returns correct next id', () => {
            const dir = tempDir();
            appendManifest(dir, makeEntry('epoch-01'));
            expect(nextEpochId(readManifest(dir))).to.equal('epoch-02');
        });
    });
});

// ---------------------------------------------------------------------------
// Helpers shared by new test suites
// ---------------------------------------------------------------------------

const ADDR_A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ADDR_B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

function makeDistribution (): [string, bigint][] {
    return [
        [ADDR_A, 100n],
        [ADDR_B, 200n],
    ];
}

function makeProposal (tree: TreeJson, epochId: string): ProposalJson {
    return {
        epochId,
        generatedAt: tree.generatedAt,
        root: tree.root,
        totalDistributed: tree.totalDistributed,
        leafCount: tree.leafCount,
        pipelineVersion: '0.0.2',
        chain: 'test',
        chainId: 31337,
        distributorAddress: ADDR_A,
        calldata: '',
    };
}

// ---------------------------------------------------------------------------
// ConfigError
// ---------------------------------------------------------------------------

describe('ConfigError', () => {
    it('is an instance of Error', () => {
        const err = new ConfigError('something went wrong');
        expect(err).to.be.instanceOf(Error);
    });

    it('is distinguishable via instanceof', () => {
        const err = new ConfigError('bad config');
        expect(err).to.be.instanceOf(ConfigError);
        expect(err).to.be.instanceOf(Error);
    });

    it('message equals constructor arg', () => {
        const msg = 'pipeline.config.json not found';
        const err = new ConfigError(msg);
        expect(err.message).to.equal(msg);
    });
});

// ---------------------------------------------------------------------------
// loadConfig
// ---------------------------------------------------------------------------

describe('loadConfig', () => {
    let origCwd: string;
    beforeEach(() => { origCwd = process.cwd(); });
    afterEach(() => { process.chdir(origCwd); });

    it('throws ConfigError when pipeline.config.json is missing', () => {
        const dir = tempDir();
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, 'pipeline.config.json not found');
    });

    it('throws ConfigError when backingRatio is missing', () => {
        const dir = tempDir();
        const cfg = {
            chains: {
                anvil: {
                    chainId: 1,
                    rpcUrl: 'http://localhost:8545',
                    distributorAddress: '0x0000000000000000000000000000000000000000',
                    tokenAddress: '0x0000000000000000000000000000000000000000',
                },
            },
        };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, /backingRatio/);
    });

    it('throws ConfigError when chains is missing', () => {
        const dir = tempDir();
        const cfg = { backingRatio: 1.0 };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, /chains/);
    });

    it('throws ConfigError when chains is an array instead of object', () => {
        const dir = tempDir();
        const cfg = { backingRatio: 1.0, chains: [] };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, /chains/);
    });

    it('throws ConfigError when a chain entry is missing rpcUrl', () => {
        const dir = tempDir();
        const cfg = {
            backingRatio: 1.0,
            chains: {
                anvil: {
                    chainId: 31337,
                    distributorAddress: '0x0000000000000000000000000000000000000000',
                    tokenAddress: '0x0000000000000000000000000000000000000000',
                },
            },
        };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, /rpcUrl/);
    });

    it('throws ConfigError when a chain entry is missing distributorAddress', () => {
        const dir = tempDir();
        const cfg = {
            backingRatio: 1.0,
            chains: {
                anvil: {
                    chainId: 31337,
                    rpcUrl: 'http://localhost:8545',
                    tokenAddress: '0x0000000000000000000000000000000000000000',
                },
            },
        };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, /distributorAddress/);
    });

    it('throws ConfigError when a chain entry is missing tokenAddress', () => {
        const dir = tempDir();
        const cfg = {
            backingRatio: 1.0,
            chains: {
                anvil: {
                    chainId: 31337,
                    rpcUrl: 'http://localhost:8545',
                    distributorAddress: '0x0000000000000000000000000000000000000000',
                },
            },
        };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        expect(() => loadConfig()).to.throw(ConfigError, /tokenAddress/);
    });

    it('returns parsed config for a valid config file', () => {
        const dir = tempDir();
        const cfg = {
            backingRatio: 1.5,
            chains: {
                anvil: {
                    chainId: 31337,
                    rpcUrl: 'http://localhost:8545',
                    distributorAddress: '0x0000000000000000000000000000000000000000',
                    tokenAddress: '0x0000000000000000000000000000000000000000',
                },
            },
        };
        fs.writeFileSync(path.join(dir, 'pipeline.config.json'), JSON.stringify(cfg));
        process.chdir(dir);
        const result = loadConfig();
        expect(result.backingRatio).to.equal(1.5);
        expect(Object.keys(result.chains)).to.include('anvil');
    });
});

// ---------------------------------------------------------------------------
// crossCheckRoot
// ---------------------------------------------------------------------------

describe('crossCheckRoot', () => {
    it('passes when tree matches distribution', () => {
        const dir = tempDir();
        const values = makeDistribution();
        const tree = generateTreeJson(values);
        const distPath = path.join(dir, 'distribution.json');
        const distData = values.map(([address, cumulativeAmount]) => ({
            address,
            cumulativeAmount: cumulativeAmount.toString(),
        }));
        fs.writeFileSync(distPath, JSON.stringify(distData));

        const result = crossCheckRoot(tree, distPath);
        expect(result.passed).to.be.true;
        expect(result.rule).to.equal('distribution-cross-check');
        expect(result.message).to.include(tree.root.slice(0, 10));
    });

    it('fails when cumulativeAmount is modified in distribution', () => {
        const dir = tempDir();
        const values = makeDistribution();
        const tree = generateTreeJson(values);

        // Write a tampered distribution with a different amount
        const tamperedData = [
            { address: ADDR_A, cumulativeAmount: '999' },
            { address: ADDR_B, cumulativeAmount: '200' },
        ];
        const distPath = path.join(dir, 'distribution.json');
        fs.writeFileSync(distPath, JSON.stringify(tamperedData));

        const result = crossCheckRoot(tree, distPath);
        expect(result.passed).to.be.false;
        expect(result.message).to.include('root');
        expect(result.message).to.include('totalDistributed');
    });
});

// ---------------------------------------------------------------------------
// crossCheckProposal
// ---------------------------------------------------------------------------

describe('crossCheckProposal', () => {
    it('passes when all fields match', () => {
        const tree = generateTreeJson(makeDistribution());
        const epochId = 'epoch-01';
        const proposal = makeProposal(tree, epochId);

        const result = crossCheckProposal(tree, proposal);
        expect(result.passed).to.be.true;
        expect(result.rule).to.equal('proposal-consistency');
        expect(result.message).to.include('proposal.json consistent');
    });

    it('fails when root mismatches', () => {
        const tree = generateTreeJson(makeDistribution());
        const epochId = 'epoch-01';
        const proposal = makeProposal(tree, epochId);
        proposal.root = '0xdeadbeef';

        const result = crossCheckProposal(tree, proposal);
        expect(result.passed).to.be.false;
        expect(result.message).to.include('root');
    });

    it('fails and lists all mismatched fields when multiple fields differ', () => {
        const tree = generateTreeJson(makeDistribution());
        const epochId = 'epoch-01';
        const proposal = makeProposal(tree, epochId);
        proposal.root = '0xdeadbeef';
        proposal.leafCount = 999;

        const result = crossCheckProposal(tree, proposal);
        expect(result.passed).to.be.false;
        expect(result.message).to.include('root');
        expect(result.message).to.include('leafCount');
    });
});

// ---------------------------------------------------------------------------
// parseJsonFile
// ---------------------------------------------------------------------------

describe('parseJsonFile', () => {
    it('parses valid JSON and returns typed object', () => {
        const dir = tempDir();
        const obj = { foo: 'bar', n: 42 };
        const p = path.join(dir, 'test.json');
        fs.writeFileSync(p, JSON.stringify(obj));
        const result = parseJsonFile<typeof obj>(p, 'test.json');
        expect(result).to.deep.equal(obj);
    });

    it('throws ConfigError for invalid JSON', () => {
        const dir = tempDir();
        const p = path.join(dir, 'bad.json');
        fs.writeFileSync(p, '{ not valid json }');
        expect(() => parseJsonFile(p, 'bad.json')).to.throw(ConfigError, /not valid JSON/);
    });

    it('propagates IO error (not ConfigError) for non-existent file', () => {
        const p = path.join('/nonexistent-dir-sway-test', 'missing.json');
        let thrown: unknown;
        try { parseJsonFile(p, 'missing.json'); } catch (e) { thrown = e; }
        expect(thrown).to.be.instanceOf(Error);
        expect(thrown).not.to.be.instanceOf(ConfigError);
    });
});

// ---------------------------------------------------------------------------
// loadChainContext
// ---------------------------------------------------------------------------

function makeConfig (chains: Record<string, ChainConfig>): PipelineConfig {
    return { chains, backingRatio: 1.0 };
}

function makeChainConfig (): ChainConfig {
    return {
        chainId: 31337,
        rpcUrl: 'http://localhost:8545',
        distributorAddress: '0x0000000000000000000000000000000000000000',
        tokenAddress: '0x0000000000000000000000000000000000000001',
    };
}

describe('loadChainContext', () => {
    let origCwd: string;
    beforeEach(() => { origCwd = process.cwd(); });
    afterEach(() => { process.chdir(origCwd); });

    it('throws ConfigError listing available chains when chain is unknown', () => {
        const config = makeConfig({ anvil: makeChainConfig(), mainnet: makeChainConfig() });
        let err: unknown;
        try { loadChainContext(config, 'missing'); } catch (e) { err = e; }
        expect(err).to.be.instanceOf(ConfigError);
        expect((err as Error).message).to.include('anvil');
        expect((err as Error).message).to.include('mainnet');
    });

    it('returns chainConfig and chainDir for a valid chain', () => {
        const dir = fs.realpathSync(tempDir());
        process.chdir(dir);
        const cc = makeChainConfig();
        const config = makeConfig({ anvil: cc });
        const { chainConfig, chainDir } = loadChainContext(config, 'anvil');
        expect(chainConfig).to.equal(cc);
        expect(chainDir).to.equal(path.resolve(dir, 'distributions', 'anvil'));
    });
});

// ---------------------------------------------------------------------------
// loadPreviousTree
// ---------------------------------------------------------------------------

describe('loadPreviousTree', () => {
    it('returns undefined when prevEpoch is undefined', () => {
        expect(loadPreviousTree('/any/dir', undefined)).to.be.undefined;
    });

    it('throws ConfigError when previous tree.json does not exist', () => {
        const dir = tempDir();
        expect(() => loadPreviousTree(dir, 'epoch-01'))
            .to.throw(ConfigError, /previous tree\.json not found/);
    });

    it('returns parsed TreeJson when file exists', () => {
        const dir = tempDir();
        const epochDir = path.join(dir, 'epoch-01');
        fs.mkdirSync(epochDir, { recursive: true });
        const tree = generateTreeJson([[ADDR_A, 100n]]);
        fs.writeFileSync(path.join(epochDir, 'tree.json'), JSON.stringify(tree, null, 2));
        const result = loadPreviousTree(dir, 'epoch-01');
        expect(result).to.exist;
        expect(result!.root).to.equal(tree.root);
    });
});

// ---------------------------------------------------------------------------
// parsePreviousArg
// ---------------------------------------------------------------------------

describe('parsePreviousArg', () => {
    it('returns undefined when no flag and empty env', () => {
        expect(parsePreviousArg([], {})).to.be.undefined;
    });

    it('returns epoch id from --previous flag', () => {
        expect(parsePreviousArg(['--previous', 'epoch-01'], {})).to.equal('epoch-01');
    });

    it('throws ConfigError when --previous has no value and no env fallback', () => {
        expect(() => parsePreviousArg(['--previous'], {}))
            .to.throw(ConfigError, /--previous requires/);
    });

    it('throws ConfigError for invalid epoch format', () => {
        expect(() => parsePreviousArg(['--previous', 'bad-epoch'], {}))
            .to.throw(ConfigError, /invalid previous epoch id/);
    });

    it('falls back to PIPELINE_PREVIOUS_EPOCH env when no flag', () => {
        expect(parsePreviousArg([], { PIPELINE_PREVIOUS_EPOCH: 'epoch-03' })).to.equal('epoch-03');
    });

    it('prefers --previous flag value over env', () => {
        expect(parsePreviousArg(
            ['--previous', 'epoch-02'],
            { PIPELINE_PREVIOUS_EPOCH: 'epoch-01' },
        )).to.equal('epoch-02');
    });
});

// ---------------------------------------------------------------------------
// parsePipelineArgs
// ---------------------------------------------------------------------------

describe('parsePipelineArgs', () => {
    it('throws ConfigError (with usage string) when chain is missing', () => {
        expect(() => parsePipelineArgs([], {}, { usage: 'test.ts <chain>' }))
            .to.throw(ConfigError, /test\.ts <chain>/);
    });

    it('throws ConfigError when requireEpochId true and epochId missing', () => {
        expect(() => parsePipelineArgs(
            ['anvil'],
            {},
            { usage: 'test.ts <chain> <epoch-id>', requireEpochId: true },
        )).to.throw(ConfigError, /epoch-id is required/);
    });

    it('reads argv[1] as epochId when epochIdFromArg is true', () => {
        const result = parsePipelineArgs(
            ['anvil', 'epoch-05'],
            {},
            { usage: 'test.ts <chain> <epoch-id>', requireEpochId: true, epochIdFromArg: true },
        );
        expect(result.epochId).to.equal('epoch-05');
    });

    it('reads PIPELINE_EPOCH from env when epochIdFromArg is false', () => {
        const result = parsePipelineArgs(
            ['anvil'],
            { PIPELINE_EPOCH: 'epoch-07' },
            { usage: 'test.ts <chain>' },
        );
        expect(result.epochId).to.equal('epoch-07');
    });

    it('returns correct chain, epochId, and explicitPrevious for valid args', () => {
        const result = parsePipelineArgs(
            ['anvil', 'epoch-02', '--previous', 'epoch-01'],
            {},
            { usage: 'test.ts <chain> <epoch-id>', requireEpochId: true, epochIdFromArg: true },
        );
        expect(result.chain).to.equal('anvil');
        expect(result.epochId).to.equal('epoch-02');
        expect(result.explicitPrevious).to.equal('epoch-01');
    });

    it('throws ConfigError for invalid epochId format', () => {
        expect(() => parsePipelineArgs(
            ['anvil', 'bad'],
            {},
            { usage: 'test.ts <chain> <epoch-id>', requireEpochId: true, epochIdFromArg: true },
        )).to.throw(ConfigError, /invalid epoch-id/);
    });

    it('requireEpochId: true overload narrows epochId to string', () => {
        // TypeScript compile-time check — at runtime epochId is a string
        const result = parsePipelineArgs(
            ['anvil', 'epoch-01'],
            {},
            { usage: 'test.ts <chain> <epoch-id>', requireEpochId: true, epochIdFromArg: true },
        );
        // If this compiled without `!`, the overload narrowed correctly
        const id: string = result.epochId;
        expect(id).to.equal('epoch-01');
    });
});
