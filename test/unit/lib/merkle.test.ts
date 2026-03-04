import { expect } from 'chai';
import {
    createMerkleDrop,
    verifyMerkleProof,
    calculateMerkleHeight,
} from '../../../src/lib/merkle';
import { testWallets, testAmounts } from '../../fixtures/test-data';

describe('Merkle Library', () => {
    describe('createMerkleDrop', () => {
        it('should create merkle drop with correct structure', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;

            const drop = createMerkleDrop(wallets, amounts);

            expect(drop).to.have.property('root');
            expect(drop).to.have.property('proofs');

            expect(drop.proofs).to.have.lengthOf(wallets.length);
            expect(drop.root).to.be.a('string');
            expect(drop.root).to.match(/^0x[0-9a-fA-F]{64}$/);
        });

        it('should create valid merkle proofs that verify round-trip', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;

            const drop = createMerkleDrop(wallets, amounts);

            for (let i = 0; i < wallets.length; i++) {
                const isValid = verifyMerkleProof(
                    drop.root,
                    ['address', 'uint256'],
                    [wallets[i], amounts[i]],
                    drop.proofs[i],
                );
                expect(isValid).to.be.true;
            }
        });

        it('should throw on empty distribution', () => {
            expect(() => createMerkleDrop([], [])).to.throw('Empty distribution');
        });

        it('should throw on length mismatch', () => {
            const wallets = testWallets.map(w => w.address);
            expect(() => createMerkleDrop(wallets, [1n])).to.throw('Addresses/amounts length mismatch');
        });

        it('should create deterministic merkle root', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;

            const drop1 = createMerkleDrop(wallets, amounts);
            const drop2 = createMerkleDrop(wallets, amounts);

            expect(drop1.root).to.equal(drop2.root);
        });
    });

    describe('verifyMerkleProof', () => {
        it('should verify valid proof', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;
            const drop = createMerkleDrop(wallets, amounts);

            const isValid = verifyMerkleProof(
                drop.root,
                ['address', 'uint256'],
                [wallets[0], amounts[0]],
                drop.proofs[0],
            );

            expect(isValid).to.be.true;
        });

        it('should reject invalid proof (wrong wallet)', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;
            const drop = createMerkleDrop(wallets, amounts);

            const isValid = verifyMerkleProof(
                drop.root,
                ['address', 'uint256'],
                [wallets[1], amounts[0]],
                drop.proofs[0],
            );

            expect(isValid).to.be.false;
        });

        it('should reject proof with wrong amount', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;
            const drop = createMerkleDrop(wallets, amounts);

            const isValid = verifyMerkleProof(
                drop.root,
                ['address', 'uint256'],
                [wallets[0], amounts[1]],
                drop.proofs[0],
            );

            expect(isValid).to.be.false;
        });

        it('should reject proof with wrong root', () => {
            const wallets = testWallets.map(w => w.address);
            const amounts = testAmounts;
            const drop = createMerkleDrop(wallets, amounts);

            const wrongRoot = '0x' + '00'.repeat(32);
            const isValid = verifyMerkleProof(
                wrongRoot,
                ['address', 'uint256'],
                [wallets[0], amounts[0]],
                drop.proofs[0],
            );

            expect(isValid).to.be.false;
        });
    });

    describe('calculateMerkleHeight', () => {
        it('should calculate correct height for power of 2', () => {
            expect(calculateMerkleHeight(1)).to.equal(0);
            expect(calculateMerkleHeight(2)).to.equal(1);
            expect(calculateMerkleHeight(4)).to.equal(2);
            expect(calculateMerkleHeight(8)).to.equal(3);
            expect(calculateMerkleHeight(16)).to.equal(4);
        });

        it('should calculate correct height for non-power of 2', () => {
            expect(calculateMerkleHeight(3)).to.equal(2);
            expect(calculateMerkleHeight(5)).to.equal(3);
            expect(calculateMerkleHeight(7)).to.equal(3);
            expect(calculateMerkleHeight(9)).to.equal(4);
            expect(calculateMerkleHeight(15)).to.equal(4);
        });

        it('should throw on zero leafCount', () => {
            expect(() => calculateMerkleHeight(0)).to.throw('leafCount must be positive');
        });

        it('should throw on negative leafCount', () => {
            expect(() => calculateMerkleHeight(-1)).to.throw('leafCount must be positive');
        });

        it('should handle large numbers', () => {
            expect(calculateMerkleHeight(1000)).to.equal(10);
            expect(calculateMerkleHeight(10000)).to.equal(14);
        });
    });
});
