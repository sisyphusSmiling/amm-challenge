import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expect } from 'chai';
import {
    epochNum, formatEpochId, nextEpochId, previousEpochId,
    readManifest, appendManifest, EPOCH_RE,
    EpochMetadata,
} from '../../../pipeline/lib';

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
