import '@nomicfoundation/hardhat-chai-matchers';
import { loadFixture } from '@nomicfoundation/hardhat-network-helpers';
import { expect } from '@1inch/solidity-utils';
import { Contract, Signer } from 'ethers';
import { TestMerkleDropData } from '../../fixtures/test-data';
const hre = require('hardhat');
const { ethers } = hre;

interface CumulativeMerkleDropBehaviorConfig {
    initContracts: () => Promise<{ token: Contract; drop: Contract }>;
    functions: {
        makeFirstDrop: (
            token: Contract,
            drop: Contract,
            allWallets: Signer[],
            params: { amounts: bigint[]; deposit: bigint }
        ) => Promise<TestMerkleDropData>;
        makeSecondDrop: (
            token: Contract,
            drop: Contract,
            allWallets: Signer[],
            params: { amounts: bigint[]; deposit: bigint }
        ) => Promise<TestMerkleDropData>;
    };
    makeFirstDropParams: {
        amounts: bigint[];
        deposit: bigint;
    };
    makeSecondDropParams: {
        amounts: bigint[];
        deposit: bigint;
    };
}

export function shouldBehaveLikeCumulativeMerkleDropFor4WalletsWithBalances1234 ({
    initContracts,
    functions: { makeFirstDrop, makeSecondDrop },
    makeFirstDropParams,
    makeSecondDropParams,
}: CumulativeMerkleDropBehaviorConfig) {
    describe('Double drop for wallets', function () {
        async function deployContractsFixture () {
            const wallets = await ethers.getSigners();

            const { token, drop } = await initContracts();
            const firstDropData = await makeFirstDrop(token, drop, wallets, makeFirstDropParams);

            // Claim epoch 1 for all wallets so cumulativeClaimed is set before epoch 2
            for (let i = 0; i < 4; i++) {
                await drop.claim(
                    await firstDropData.wallets[i].getAddress(),
                    makeFirstDropParams.amounts[i],
                    firstDropData.root,
                    firstDropData.proofs[i],
                );
            }

            const secondDropData = await makeSecondDrop(token, drop, wallets, makeSecondDropParams);

            return {
                contracts: { drop },
                other: { firstDropData, secondDropData },
            };
        }

        for (let i = 0; i < 4; i++) {
            describe(`Wallet ${i + 1}`, function () {
                it('should succeed to claim', async function () {
                    const {
                        contracts: { drop },
                        other: { secondDropData },
                    } = await loadFixture(deployContractsFixture);

                    const walletAddress = await secondDropData.wallets[i].getAddress();

                    const claimTx = drop.claim(
                        await secondDropData.wallets[i].getAddress(),
                        makeSecondDropParams.amounts[i],
                        secondDropData.root,
                        secondDropData.proofs[i],
                    );

                    await expect(claimTx).to.emit(drop, 'Claimed').withArgs(walletAddress, (makeSecondDropParams.amounts[i] - makeFirstDropParams.amounts[i]).toString());
                });

                it('should fail to claim from the first drop', async function () {
                    const {
                        contracts: { drop },
                        other: { firstDropData, secondDropData },
                    } = await loadFixture(deployContractsFixture);

                    await drop.claim(
                        await secondDropData.wallets[i].getAddress(),
                        makeSecondDropParams.amounts[i],
                        secondDropData.root,
                        secondDropData.proofs[i],
                    );

                    const claimTx = drop.claim(
                        await firstDropData.wallets[i].getAddress(),
                        makeFirstDropParams.amounts[i],
                        firstDropData.root,
                        firstDropData.proofs[i],
                    );

                    await expect(claimTx).to.be.revertedWithCustomError(drop, 'MerkleRootWasUpdated');
                });

                it('should fail to claim second time', async function () {
                    const {
                        contracts: { drop },
                        other: { secondDropData },
                    } = await loadFixture(deployContractsFixture);

                    await drop.claim(
                        await secondDropData.wallets[i].getAddress(),
                        makeSecondDropParams.amounts[i],
                        secondDropData.root,
                        secondDropData.proofs[i],
                    );

                    const claimTx2 = drop.claim(
                        await secondDropData.wallets[i].getAddress(),
                        makeSecondDropParams.amounts[i],
                        secondDropData.root,
                        secondDropData.proofs[i],
                    );

                    await expect(claimTx2).to.be.revertedWithCustomError(drop, 'NothingToClaim');
                });
            });
        }
    });
}
