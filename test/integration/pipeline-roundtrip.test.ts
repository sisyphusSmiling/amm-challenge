import '@nomicfoundation/hardhat-chai-matchers';
import { deployContract, expect } from '@1inch/solidity-utils';
import { Contract } from 'ethers';
import { generateTreeJson } from '../../src/lib/tree';
const hre = require('hardhat');
const { ethers } = hre;

async function deployContracts (): Promise<{ token: Contract; drop: Contract; owner: Awaited<ReturnType<typeof ethers.getSigners>>[0] }> {
    const [owner] = await ethers.getSigners();
    const token = await deployContract('TokenMock', ['SWAY Token', 'SWAY']) as unknown as Contract;
    const drop = await deployContract('CumulativeMerkleDrop', [await token.getAddress(), owner.address]) as unknown as Contract;
    return { token, drop, owner };
}

describe('Pipeline round-trip integration', function () {
    this.timeout(60000);

    describe('Test 1 — Basic round-trip (epoch test-001)', () => {
        it('should claim all entries correctly from a generated tree', async () => {
            const { token, drop } = await deployContracts();
            const [, s1, s2, s3, s4, s5] = await ethers.getSigners();

            const values: [string, bigint][] = [
                [s1.address, 100n],
                [s2.address, 200n],
                [s3.address, 300n],
                [s4.address, 400n],
                [s5.address, 500n],
            ];
            const tree = generateTreeJson(values);

            await drop.setMerkleRoot(tree.root, BigInt(tree.totalDistributed));
            await token.mint(await drop.getAddress(), BigInt(tree.totalDistributed));

            for (const [address, { cumulativeAmount, proof }] of Object.entries(tree.proofs)) {
                await expect(
                    drop.claim(address, BigInt(cumulativeAmount), tree.root, proof),
                )
                    .to.emit(drop, 'Claimed')
                    .withArgs(address, BigInt(cumulativeAmount));

                expect(await token.balanceOf(address)).to.equal(BigInt(cumulativeAmount));
            }
        });
    });

    describe('Test 3 — Double-claim prevention', () => {
        it('should revert NothingToClaim on a second claim with the same args', async () => {
            const { token, drop } = await deployContracts();
            const [, s1, s2, s3, s4, s5] = await ethers.getSigners();

            const values: [string, bigint][] = [
                [s1.address, 100n],
                [s2.address, 200n],
                [s3.address, 300n],
                [s4.address, 400n],
                [s5.address, 500n],
            ];
            const tree = generateTreeJson(values);

            await drop.setMerkleRoot(tree.root, BigInt(tree.totalDistributed));
            await token.mint(await drop.getAddress(), BigInt(tree.totalDistributed));

            const firstAddr = Object.keys(tree.proofs)[0];
            const { cumulativeAmount, proof } = tree.proofs[firstAddr];

            // First claim succeeds
            await expect(
                drop.claim(firstAddr, BigInt(cumulativeAmount), tree.root, proof),
            ).to.emit(drop, 'Claimed');

            // Second claim with same args reverts
            await expect(
                drop.claim(firstAddr, BigInt(cumulativeAmount), tree.root, proof),
            ).to.be.revertedWithCustomError(drop, 'NothingToClaim');
        });
    });

    describe('Test 2 — Epoch 1→2 delta claim', () => {
        it('should handle partial epoch-1 claims then full epoch-2 claims correctly', async () => {
            const { token, drop } = await deployContracts();
            const [, s1, s2, s3, s4, s5] = await ethers.getSigners();

            // --- Epoch 1 setup ---
            const values1: [string, bigint][] = [
                [s1.address, 100n],
                [s2.address, 200n],
                [s3.address, 300n],
                [s4.address, 400n],
                [s5.address, 500n],
            ];
            const tree1 = generateTreeJson(values1);

            await drop.setMerkleRoot(tree1.root, BigInt(tree1.totalDistributed));
            await token.mint(await drop.getAddress(), BigInt(tree1.totalDistributed));

            const addrs1 = Object.keys(tree1.proofs);

            // First 2 addresses claim from epoch 1
            for (const addr of addrs1.slice(0, 2)) {
                const { cumulativeAmount, proof } = tree1.proofs[addr];
                await expect(
                    drop.claim(addr, BigInt(cumulativeAmount), tree1.root, proof),
                ).to.emit(drop, 'Claimed').withArgs(addr, BigInt(cumulativeAmount));
            }

            // --- Epoch 2 setup (cumulative increases) ---
            const values2: [string, bigint][] = [
                [s1.address, 150n],
                [s2.address, 280n],
                [s3.address, 420n],
                [s4.address, 580n],
                [s5.address, 700n],
            ];
            const tree2 = generateTreeJson(values2);
            const delta = BigInt(tree2.totalDistributed) - BigInt(tree1.totalDistributed);

            await drop.setMerkleRoot(tree2.root, BigInt(tree2.totalDistributed));
            await token.mint(await drop.getAddress(), delta);

            const addrs2 = Object.keys(tree2.proofs);

            // First 2 addresses claim again — receive only delta (epoch2 - epoch1)
            for (const addr of addrs2.slice(0, 2)) {
                const { cumulativeAmount: amt2, proof } = tree2.proofs[addr];
                const amt1 = BigInt(tree1.proofs[addr].cumulativeAmount);
                const expectedDelta = BigInt(amt2) - amt1;
                await expect(
                    drop.claim(addr, BigInt(amt2), tree2.root, proof),
                ).to.emit(drop, 'Claimed').withArgs(addr, expectedDelta);
            }

            // Last 3 addresses claim for the first time — receive full epoch-2 amounts
            for (const addr of addrs2.slice(2)) {
                const { cumulativeAmount, proof } = tree2.proofs[addr];
                await expect(
                    drop.claim(addr, BigInt(cumulativeAmount), tree2.root, proof),
                ).to.emit(drop, 'Claimed').withArgs(addr, BigInt(cumulativeAmount));
            }

            // All balances should equal epoch-2 cumulative amounts
            for (const [addr, { cumulativeAmount }] of Object.entries(tree2.proofs)) {
                expect(await token.balanceOf(addr)).to.equal(BigInt(cumulativeAmount));
            }
        });
    });
});
