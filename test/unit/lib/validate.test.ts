import { expect } from 'chai';
import { generateTreeJson, TreeJson } from '../../../src/lib/tree';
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
        it('should fail on empty proofs array', () => {
            const doc = makeValidTree();
            doc.proofs = [];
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
            (doc.proofs[0] as any).proof = undefined; // eslint-disable-line @typescript-eslint/no-explicit-any

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-coverage');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail proof-coverage when multi-leaf tree has empty proof', () => {
            const doc = makeValidTree();
            // Multi-leaf tree: empty proof array should fail
            doc.proofs[0].proof = [];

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
            if (doc.proofs[0].proof.length > 0) {
                doc.proofs[0].proof[0] = '0x' + 'ff'.repeat(32);
            } else {
                doc.proofs[0].cumulativeAmount = '999999';
            }

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'proof-validity');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail leaf-count when leafCount is wrong', () => {
            const doc = makeValidTree();
            doc.leafCount = doc.proofs.length + 5;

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
            const doc = makeValidTree();
            doc.proofs[0].address = doc.proofs[0].address.toLowerCase();

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'address-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should fail amount-format when amount is negative', () => {
            const doc = makeValidTree();
            doc.proofs[0].cumulativeAmount = '-1';

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'amount-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
        });

        it('should count all invalid amounts, not just the first', () => {
            const doc = makeValidTree();
            doc.proofs[0].cumulativeAmount = '-1';
            doc.proofs[1].cumulativeAmount = 'not-a-number';

            const results = validateTreeJson(doc);
            const rule = results.find(r => r.rule === 'amount-format');

            expect(rule).to.exist;
            expect(rule!.passed).to.be.false;
            expect(rule!.message).to.include('2 amounts are invalid');
        });

        it('should fail cross-epoch-monotonicity when amount decreases', () => {
            const doc = makeValidTree();
            const previousDoc = makeValidTree();
            previousDoc.proofs[0].cumulativeAmount = (BigInt(doc.proofs[0].cumulativeAmount) + 1000n).toString();

            const results = validateTreeJson(doc, previousDoc);
            const rule = results.find(r => r.rule === 'cross-epoch-monotonicity');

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
});
