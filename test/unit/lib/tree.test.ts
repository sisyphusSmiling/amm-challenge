import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { expect } from 'chai';
import { generateTreeJson, loadDistributionInput } from '../../../src/lib/tree';
import { testWallets, testAmounts } from '../../fixtures/test-data';

describe('Tree Library', () => {
    describe('generateTreeJson', () => {
        it('should produce correct sway-merkle-tree-v1 format', () => {
            const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const result = generateTreeJson(values);

            expect(result.format).to.equal('sway-merkle-tree-v1');
            expect(result.generatedAt).to.match(/^\d{4}-\d{2}-\d{2}T/);
            expect(result.root).to.match(/^0x[0-9a-fA-F]{64}$/);
            expect(result.leafCount).to.equal(values.length);
            expect(Object.keys(result.proofs)).to.have.lengthOf(values.length);
        });

        it('should compute correct totalDistributed', () => {
            const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const result = generateTreeJson(values);

            const expectedTotal = testAmounts.reduce((a, b) => a + b, 0n);
            expect(result.totalDistributed).to.equal(expectedTotal.toString());
        });

        it('should produce checksummed addresses in proofs', () => {
            const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const result = generateTreeJson(values);

            for (const addr of Object.keys(result.proofs)) {
                expect(addr).to.match(/^0x[0-9a-fA-F]{40}$/);
            }
        });

        it('should produce deterministic output', () => {
            const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const result1 = generateTreeJson(values);
            const result2 = generateTreeJson(values);

            expect(result1.root).to.equal(result2.root);
            expect(result1.totalDistributed).to.equal(result2.totalDistributed);
        });

        it('should include proof arrays for each entry', () => {
            const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const result = generateTreeJson(values);

            for (const entry of Object.values(result.proofs)) {
                expect(entry.proof).to.be.an('array');
                expect(entry.cumulativeAmount).to.be.a('string');
                expect(entry.leafIndex).to.be.a('number');
            }

            const leafCount = result.leafCount;
            const sortedIndices = Object.values(result.proofs)
                .map(e => e.leafIndex)
                .sort((a, b) => a - b);
            expect(sortedIndices).to.deep.equal([...Array(leafCount).keys()]);
        });

        it('should throw on empty input', () => {
            expect(() => generateTreeJson([])).to.throw('Cannot generate tree from empty input');
        });

        it('should throw on duplicate address', () => {
            const values: [string, bigint][] = [
                [testWallets[0].address, 100n],
                [testWallets[0].address, 200n],
            ];
            expect(() => generateTreeJson(values)).to.throw('Duplicate address');
        });

        it('should throw on invalid address', () => {
            const values: [string, bigint][] = [['not-an-address', 100n]];
            expect(() => generateTreeJson(values)).to.throw('Invalid address');
        });

        it('should throw on zero amount', () => {
            const values: [string, bigint][] = [[testWallets[0].address, 0n]];
            expect(() => generateTreeJson(values)).to.throw('Amount must be positive');
        });

        it('should throw on negative amount', () => {
            const values: [string, bigint][] = [[testWallets[0].address, -1n]];
            expect(() => generateTreeJson(values)).to.throw('Amount must be positive');
        });

        it('should throw on amount exceeding uint256 max', () => {
            const values: [string, bigint][] = [[testWallets[0].address, 2n ** 256n]];
            expect(() => generateTreeJson(values)).to.throw('overflow');
        });

        it('should handle single entry', () => {
            const values: [string, bigint][] = [[testWallets[0].address, testAmounts[0]]];
            const result = generateTreeJson(values);

            expect(result.leafCount).to.equal(1);
            expect(Object.keys(result.proofs)).to.have.lengthOf(1);
            const firstEntry = Object.values(result.proofs)[0];
            expect(firstEntry.proof).to.have.lengthOf(0);
        });
    });

    describe('loadDistributionInput', () => {
        let tmpDir: string;

        beforeEach(() => {
            tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-test-'));
        });

        afterEach(() => {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        });

        it('should load from JSON file', () => {
            const data = [
                { address: testWallets[0].address, cumulativeAmount: '100' },
                { address: testWallets[1].address, cumulativeAmount: '200' },
            ];
            const filePath = path.join(tmpDir, 'input.json');
            fs.writeFileSync(filePath, JSON.stringify(data));

            const result = loadDistributionInput(filePath);

            expect(result).to.have.lengthOf(2);
            expect(result[0][0]).to.equal(testWallets[0].address);
            expect(result[0][1]).to.equal(100n);
            expect(result[1][0]).to.equal(testWallets[1].address);
            expect(result[1][1]).to.equal(200n);
        });

        it('should load from CSV file', () => {
            const csv = 'address,cumulativeAmount\n' +
                `${testWallets[0].address},100\n` +
                `${testWallets[1].address},200\n`;
            const filePath = path.join(tmpDir, 'input.csv');
            fs.writeFileSync(filePath, csv);

            const result = loadDistributionInput(filePath);

            expect(result).to.have.lengthOf(2);
            expect(result[0][0]).to.equal(testWallets[0].address);
            expect(result[0][1]).to.equal(100n);
        });

        it('should throw on unsupported file format', () => {
            const filePath = path.join(tmpDir, 'input.txt');
            fs.writeFileSync(filePath, 'some data');

            expect(() => loadDistributionInput(filePath)).to.throw('Unsupported file format');
        });
    });
});
