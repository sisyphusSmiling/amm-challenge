import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expect } from 'chai';
import {
    epochNum, formatEpochId, nextEpochId, previousEpochId,
    readManifest, appendManifest, EPOCH_RE,
    EpochMetadata,
    ConfigError, loadConfig, crossCheckRoot, crossCheckProposal, ProposalJson,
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
