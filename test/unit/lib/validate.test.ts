import { expect } from 'chai';
import { generateTreeJson, TreeJson, ProofEntry } from '../../../src/lib/tree';
import { validateTreeJson, SUPPORTED_FORMATS } from '../../../src/lib/validate';
import { testWallets, testAmounts } from '../../fixtures/test-data';

function makeValidTree (): TreeJson {
    const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
    return generateTreeJson(values);
}

describe('Validate Library', () => {
    describe('all rules pass on valid tree', () => {
        it('should pass all validation rules', () => {
            const doc = makeValidTree();
            const results = validateTreeJson(doc);

            for (const result of results) {
                expect(result.passed, `Rule ${result.rule} failed: ${result.message}`).to.be.true;
            }
        });
    });

    describe('format check', () => {
        it('should fail on unsupported format', () => {
            const doc = makeValidTree();
            (doc as { format: string }).format = 'unknown-v99';

            const results = validateTreeJson(doc);
            expect(results).to.have.lengthOf(1);
            expect(results[0].rule).to.equal('format');
            expect(results[0].passed).to.be.false;
            expect(results[0].message).to.include('Unsupported format');
        });

        it('should fail when expectedFormat does not match', () => {
            const doc = makeValidTree();
            const results = validateTreeJson(doc, undefined, { expectedFormat: 'other-format' });
            expect(results).to.have.lengthOf(1);
            expect(results[0].rule).to.equal('format');
            expect(results[0].passed).to.be.false;
        });

        it('should pass when expectedFormat matches', () => {
            const doc = makeValidTree();
            const results = validateTreeJson(doc, undefined, { expectedFormat: 'sway-merkle-tree-v1' });
            for (const result of results) {
                expect(result.passed, `Rule ${result.rule} failed: ${result.message}`).to.be.true;
            }
        });

        it('should export SUPPORTED_FORMATS', () => {
            expect(SUPPORTED_FORMATS).to.be.an.instanceOf(Set);
            expect(SUPPORTED_FORMATS.has('sway-merkle-tree-v1')).to.be.true;
        });
    });

    describe('empty tree guard', () => {
        it('should fail on empty proofs object', () => {
            const doc = makeValidTree();
            doc.proofs = {};
            doc.leafCount = 0;

            const results = validateTreeJson(doc);
            expect(results).to.have.lengthOf(1);
            expect(results[0].rule).to.equal('non-empty');
            expect(results[0].passed).to.be.false;
            expect(results[0].message).to.include('no entries');
        });
    });

    describe('rule failures', () => {
        it('should fail root-integrity when root is tampered', () => {
            const doc = makeValidTree();
            doc.root = '0x' + '00'.repeat(32);

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'root-integrity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
            expect(rule!.message).to.include('Root mismatch');
        });

        it('should fail proof-coverage when proof is missing', () => {
            const doc = makeValidTree();
            const firstAddr = Object.keys(doc.proofs)[0];
            (doc.proofs[firstAddr] as unknown as Record<string, unknown>).proof = undefined;

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-coverage');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail proof-coverage when multi-leaf tree has empty proof', () => {
            const doc = makeValidTree();
            // Multi-leaf tree: empty proof array should fail
            const firstAddr = Object.keys(doc.proofs)[0];
            doc.proofs[firstAddr].proof = [];

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-coverage');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should pass proof-coverage for single-leaf tree with empty proof', () => {
            const values: [string, bigint][] = [[testWallets[0].address, testAmounts[0]]];
            const doc = generateTreeJson(values);

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-coverage');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.true;
        });

        it('should fail proof-validity when proof element is corrupted', () => {
            const doc = makeValidTree();
            const firstAddr = Object.keys(doc.proofs)[0];
            const firstEntry = doc.proofs[firstAddr];
            if (firstEntry.proof.length > 0) {
                firstEntry.proof[0] = '0x' + 'ff'.repeat(32);
            } else {
                firstEntry.cumulativeAmount = '999999';
            }

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-validity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail leaf-count when leafCount is wrong', () => {
            const doc = makeValidTree();
            doc.leafCount = Object.keys(doc.proofs).length + 5;

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'leaf-count');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail distribution-total when totalDistributed is wrong', () => {
            const doc = makeValidTree();
            doc.totalDistributed = '999';

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'distribution-total');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail address-format when address is not checksummed', () => {
            const doc = JSON.parse(JSON.stringify(makeValidTree())) as TreeJson;
            const firstAddr = Object.keys(doc.proofs)[0];
            const entry = doc.proofs[firstAddr];
            delete (doc.proofs as Record<string, ProofEntry>)[firstAddr];
            (doc.proofs as Record<string, ProofEntry>)[firstAddr.toLowerCase()] = entry;

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'address-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail amount-format when amount is negative', () => {
            const doc = makeValidTree();
            const firstAddr = Object.keys(doc.proofs)[0];
            doc.proofs[firstAddr].cumulativeAmount = '-1';

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'amount-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should count all invalid amounts, not just the first', () => {
            const doc = makeValidTree();
            const addrs = Object.keys(doc.proofs);
            doc.proofs[addrs[0]].cumulativeAmount = '-1';
            doc.proofs[addrs[1]].cumulativeAmount = 'not-a-number';

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'amount-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
            expect(rule!.message).to.include('2 amounts are invalid');
        });

        it('should fail cross-epoch-monotonicity when amount decreases', () => {
            const doc = makeValidTree();
            const previousDoc = makeValidTree();
            const firstAddr = Object.keys(previousDoc.proofs)[0];
            previousDoc.proofs[firstAddr].cumulativeAmount = (BigInt(doc.proofs[firstAddr].cumulativeAmount) + 1000n).toString();

            const results = validateTreeJson(doc, previousDoc);
            const rule = results.find(r => r.rule === 'cross-epoch-monotonicity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });
    });

    describe('generated-at rule', () => {
        it('should fail when generatedAt is not a valid date string', () => {
            const doc = makeValidTree();
            (doc as { generatedAt: string }).generatedAt = 'not-a-date';

            const results = validateTreeJson(doc);
            expect(results).to.have.lengthOf(1);
            expect(results[0].rule).to.equal('generated-at');
            expect(results[0].passed).to.be.false;
        });
    });

    describe('leaf-index-integrity rule', () => {
        it('should fail when a leafIndex is out of range', () => {
            const doc = makeValidTree();
            const firstAddr = Object.keys(doc.proofs)[0];
            doc.proofs[firstAddr].leafIndex = -1;

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'leaf-index-integrity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail when leafIndex values are duplicated', () => {
            const doc = makeValidTree();
            const addrs = Object.keys(doc.proofs);
            doc.proofs[addrs[0]].leafIndex = doc.proofs[addrs[1]].leafIndex;

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'leaf-index-integrity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });
    });

    describe('cross-epoch validation', () => {
        it('should pass when amounts increase', () => {
            const previousValues: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const previousDoc = generateTreeJson(previousValues);

            const currentValues: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i] + 100n]);
            const currentDoc = generateTreeJson(currentValues);

            const results = validateTreeJson(currentDoc, previousDoc);
            const rule = results.find(r => r.rule === 'cross-epoch-monotonicity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.true;
        });

        it('should skip when no previous doc', () => {
            const doc = makeValidTree();
            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'cross-epoch-monotonicity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.true;
            expect(rule!.message).to.include('skipped');
        });
    });

    describe('boundary and overflow tests', () => {
        it('should fail proof-coverage when leafCount is 1 but multiple entries have empty proofs', () => {
            const doc = makeValidTree();
            // Forge leafCount=1 so the old bug would skip the empty-proof check
            doc.leafCount = 1;
            const addrs = Object.keys(doc.proofs);
            doc.proofs[addrs[0]].proof = [];
            doc.proofs[addrs[1]].proof = [];
            doc.proofs[addrs[2]].proof = [];

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-coverage');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should not throw and should fail cross-epoch-monotonicity when previousDoc has malformed address', () => {
            const doc = makeValidTree();
            const previousDoc = makeValidTree();
            // Inject a non-Ethereum address to force getAddress() to throw
            const firstAddr = Object.keys(previousDoc.proofs)[0];
            const entry = previousDoc.proofs[firstAddr];
            delete (previousDoc.proofs as Record<string, unknown>)[firstAddr];
            (previousDoc.proofs as Record<string, unknown>)['not-an-address'] = entry;

            let results: ReturnType<typeof validateTreeJson>;
            expect(() => {
                results = validateTreeJson(doc, previousDoc);
            }).to.not.throw();

            const rule = results!.find(r => r.rule === 'cross-epoch-monotonicity');
            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail distribution-total when computed total is negative', () => {
            const doc = makeValidTree();
            // Force negative amounts (bypassing generateTreeJson validation)
            const addrs = Object.keys(doc.proofs);
            doc.proofs[addrs[0]].cumulativeAmount = '-200';
            doc.proofs[addrs[1]].cumulativeAmount = '50';
            doc.proofs[addrs[2]].cumulativeAmount = '50';
            // Craft a matching totalDistributed so Rule 5 would pass if it didn't check for negative
            doc.totalDistributed = '-100';

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'distribution-total');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
            expect(rule!.message).to.include('negative');
        });

        it('should pass amount-format for exact MAX_UINT256 value', () => {
            const doc = makeValidTree();
            const firstAddr = Object.keys(doc.proofs)[0];
            doc.proofs[firstAddr].cumulativeAmount = (2n ** 256n - 1n).toString();

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'amount-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.true;
        });

        it('should fail distribution-total when sum of amounts exceeds uint256 max', () => {
            const doc = makeValidTree();
            const halfOverflow = (2n ** 256n / 2n + 1n).toString();
            const addrs = Object.keys(doc.proofs);
            doc.proofs[addrs[0]].cumulativeAmount = halfOverflow;
            doc.proofs[addrs[1]].cumulativeAmount = halfOverflow;
            // Don't bother matching totalDistributed — Rule 5 overflow exits early

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'distribution-total');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
            expect(rule!.message).to.include('exceeds');
        });

        it('should pass cross-epoch-monotonicity when current amounts equal previous amounts', () => {
            const values: [string, bigint][] = testWallets.map((w, i) => [w.address, testAmounts[i]]);
            const previousDoc = generateTreeJson(values);
            // Current doc has identical amounts (equal, not increasing)
            const currentDoc = generateTreeJson(values.map(([addr, amt]) => [addr, amt] as [string, bigint]));

            const results = validateTreeJson(currentDoc, previousDoc);
            const rule = results.find(r => r.rule === 'cross-epoch-monotonicity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.true;
        });
    });
});
