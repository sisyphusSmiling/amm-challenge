import '@nomicfoundation/hardhat-chai-matchers';
import { loadFixture } from '@nomicfoundation/hardhat-network-helpers';
import { deployContract, expect } from '@1inch/solidity-utils';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { Contract, Signer } from 'ethers';
import { createMerkleDrop } from '../../src/lib/merkle';
import { MerkleDropData } from '../fixtures/test-data';
import { shouldBehaveLikeMerkleDropFor4WalletsWithBalances1234 } from './behaviors/MerkleDrop.behavior';
import { shouldBehaveLikeCumulativeMerkleDropFor4WalletsWithBalances1234 } from './behaviors/CumulativeMerkleDrop.behavior';
const hre = require('hardhat');
const { ethers } = hre;

interface Contracts {
    token: Contract;
    drop: Contract;
}

async function makeDrop (
    token: Contract,
    drop: Contract,
    walletsAddresses: string[],
    amounts: bigint[],
    deposit: bigint,
): Promise<MerkleDropData> {
    const values: [string, bigint][] = walletsAddresses.map((w, i) => [w, amounts[i]]);
    const tree = StandardMerkleTree.of(values, ['address', 'uint256']);
    const root = tree.root;
    const proofs = values.map((_, i) => tree.getProof(i));

    const totalAmount = amounts.reduce((a, b) => a + b, 0n);
    await drop.setMerkleRoot(root, totalAmount);
    await token.mint(drop, deposit);

    return { root, proofs };
}

describe('CumulativeMerkleDrop', function () {
    async function initContracts (): Promise<Contracts> {
        const [owner] = await ethers.getSigners();
        const token = await deployContract('TokenMock', ['1INCH Token', '1INCH']) as unknown as Contract;
        const drop = await deployContract('CumulativeMerkleDrop', [await token.getAddress(), owner.address]) as unknown as Contract;
        return { token, drop };
    }

    async function deployContractsFixture () {
        const [owner, alice, bob, carol, dan] = await ethers.getSigners();

        const { token, drop } = await initContracts();
        await Promise.all([alice, bob, carol, dan].map(w => token.mint(w, 1n)));

        return {
            accounts: { owner, alice, bob, carol, dan },
            contracts: { token, drop },
        };
    }

    describe('constructor', function () {
        it('should revert with InvalidToken when token is zero address', async function () {
            const [owner] = await ethers.getSigners();
            const drop = deployContract('CumulativeMerkleDrop', [ethers.ZeroAddress, owner.address]);
            await expect(drop).to.be.revertedWithCustomError({ interface: (await ethers.getContractFactory('CumulativeMerkleDrop')).interface }, 'InvalidToken');
        });
    });

    describe('setMerkleRoot validations', function () {
        it('should revert with InvalidMerkleRoot when setting zero root', async function () {
            const { contracts: { drop } } = await loadFixture(deployContractsFixture);
            await expect(
                drop.setMerkleRoot(ethers.ZeroHash, 100n),
            ).to.be.revertedWithCustomError(drop, 'InvalidMerkleRoot');
        });

        it('should revert with DistributionCannotDecrease when decreasing totalDistributed', async function () {
            const { contracts: { drop } } = await loadFixture(deployContractsFixture);
            const root1 = '0x' + '01'.padStart(64, '0');
            const root2 = '0x' + '02'.padStart(64, '0');
            await drop.setMerkleRoot(root1, 100n);
            await expect(
                drop.setMerkleRoot(root2, 50n),
            ).to.be.revertedWithCustomError(drop, 'DistributionCannotDecrease');
        });

        it('should emit MerkleRootUpdated with totalDistributed', async function () {
            const { contracts: { drop } } = await loadFixture(deployContractsFixture);
            const root1 = '0x' + '01'.padStart(64, '0');
            await expect(
                drop.setMerkleRoot(root1, 100n),
            ).to.emit(drop, 'MerkleRootUpdated').withArgs(ethers.ZeroHash, root1, 100n);

            const root2 = '0x' + '02'.padStart(64, '0');
            await expect(
                drop.setMerkleRoot(root2, 250n),
            ).to.emit(drop, 'MerkleRootUpdated').withArgs(root1, root2, 250n);
        });

        it('should revert when non-owner calls setMerkleRoot', async function () {
            const { accounts: { alice }, contracts: { drop } } = await loadFixture(deployContractsFixture);
            const root = '0x' + '01'.padStart(64, '0');
            await expect(
                drop.connect(alice).setMerkleRoot(root, 100n),
            ).to.be.revertedWithCustomError(drop, 'OwnableUnauthorizedAccount');
        });

        it('should track totalDistributed across multiple root updates', async function () {
            const { contracts: { drop } } = await loadFixture(deployContractsFixture);
            expect(await drop.totalDistributed()).to.equal(0n);

            const root1 = '0x' + '01'.padStart(64, '0');
            await drop.setMerkleRoot(root1, 100n);
            expect(await drop.totalDistributed()).to.equal(100n);

            const root2 = '0x' + '02'.padStart(64, '0');
            await drop.setMerkleRoot(root2, 250n);
            expect(await drop.totalDistributed()).to.equal(250n);

            // Equal value should also succeed
            const root3 = '0x' + '03'.padStart(64, '0');
            await drop.setMerkleRoot(root3, 250n);
            expect(await drop.totalDistributed()).to.equal(250n);
        });

        it('should reject re-claim after same-value root update (cumulativeClaimed not reset)', async function () {
            const { accounts: { alice }, contracts: { token, drop } } = await loadFixture(deployContractsFixture);

            const values: [string, bigint][] = [[alice.address, 100n]];
            const tree = StandardMerkleTree.of(values, ['address', 'uint256']);
            const root = tree.root;

            await drop.setMerkleRoot(root, 100n);
            await token.mint(drop, 100n);

            // Alice claims
            await drop.claim(alice.address, 100n, root, tree.getProof(0));

            // Same-value root update (same root bytes, same totalDistributed — structural no-op)
            await drop.setMerkleRoot(root, 100n);

            // Alice tries to re-claim → NothingToClaim (cumulativeClaimed must NOT have been reset)
            await expect(
                drop.claim(alice.address, 100n, root, tree.getProof(0)),
            ).to.be.revertedWithCustomError(drop, 'NothingToClaim');
        });
    });

    describe('Ownable2Step', function () {
        it('should complete two-step ownership transfer', async function () {
            const { accounts: { owner, alice }, contracts: { drop } } = await loadFixture(deployContractsFixture);
            await drop.connect(owner).transferOwnership(alice.address);
            expect(await drop.owner()).to.equal(owner.address);
            expect(await drop.pendingOwner()).to.equal(alice.address);

            await drop.connect(alice).acceptOwnership();
            expect(await drop.owner()).to.equal(alice.address);
        });

        it('should reject acceptOwnership from non-pending owner', async function () {
            const { accounts: { owner, alice, bob }, contracts: { drop } } = await loadFixture(deployContractsFixture);
            await drop.connect(owner).transferOwnership(alice.address);
            await expect(
                drop.connect(bob).acceptOwnership(),
            ).to.be.revertedWithCustomError(drop, 'OwnableUnauthorizedAccount');
        });
    });

    describe('behave like merkle drop', function () {
        async function makeDropForSomeAccounts (
            token: Contract,
            drop: Contract,
            allWallets: Signer[],
            params: { amounts: bigint[]; deposit: bigint },
        ) {
            const wallets = allWallets.slice(1, params.amounts.length + 1);
            const walletAddresses = await Promise.all(wallets.map(w => w.getAddress()));
            return {
                ...(await makeDrop(token, drop, walletAddresses, params.amounts, params.deposit)),
                wallets,
            };
        }

        describe('Single drop for 4 wallets: [1, 2, 3, 4]', function () {
            shouldBehaveLikeMerkleDropFor4WalletsWithBalances1234({
                walletsCount: 4,
                initContracts,
                functions: { makeDrop: makeDropForSomeAccounts },
                makeDropParams: {
                    amounts: [1n, 2n, 3n, 4n],
                    deposit: 10n,
                },
            });
        });

        describe('Double drop for 4 wallets: [1, 2, 3, 4] + [2, 3, 4, 5] = [3, 5, 7, 9]', function () {
            shouldBehaveLikeCumulativeMerkleDropFor4WalletsWithBalances1234({
                initContracts,
                functions: {
                    makeFirstDrop: makeDropForSomeAccounts,
                    makeSecondDrop: makeDropForSomeAccounts,
                },
                makeFirstDropParams: {
                    amounts: [1n, 2n, 3n, 4n],
                    deposit: 1n + 2n + 3n + 4n,
                },
                makeSecondDropParams: {
                    amounts: [3n, 5n, 7n, 9n],
                    deposit: 2n + 3n + 4n + 5n,
                },
            });
        });
    });

    describe('OZ StandardMerkleTree integration', function () {
        it('should verify on-chain with TS-generated proofs', async function () {
            const { accounts: { alice, bob, carol }, contracts: { token, drop } } = await loadFixture(deployContractsFixture);

            const walletAddresses = [alice.address, bob.address, carol.address];
            const amounts = [100n, 200n, 300n];

            const { root, proofs } = createMerkleDrop(walletAddresses, amounts);

            const totalAmount = amounts.reduce((a, b) => a + b, 0n);
            await drop.setMerkleRoot(root, totalAmount);
            await token.mint(drop, totalAmount);

            // Claim for each wallet using TS-generated proofs
            for (let i = 0; i < walletAddresses.length; i++) {
                const _wallet = [alice, bob, carol][i];
                await expect(
                    drop.claim(walletAddresses[i], amounts[i], root, proofs[i]),
                ).to.emit(drop, 'Claimed').withArgs(walletAddresses[i], amounts[i].toString());
                expect(await drop.cumulativeClaimed(walletAddresses[i])).to.equal(amounts[i]);
            }
        });

        it('should reject tampered proof on-chain', async function () {
            const { accounts: { alice, bob }, contracts: { token, drop } } = await loadFixture(deployContractsFixture);

            const walletAddresses = [alice.address, bob.address];
            const amounts = [100n, 200n];

            const { root, proofs } = createMerkleDrop(walletAddresses, amounts);

            const totalAmount = amounts.reduce((a, b) => a + b, 0n);
            await drop.setMerkleRoot(root, totalAmount);
            await token.mint(drop, totalAmount);

            // Try to claim alice's amount with bob's proof
            await expect(
                drop.claim(alice.address, amounts[0], root, proofs[1]),
            ).to.be.revertedWithCustomError(drop, 'InvalidProof');
        });
    });
});
