import '@nomicfoundation/hardhat-chai-matchers';
import { loadFixture } from '@nomicfoundation/hardhat-network-helpers';
import { expect } from '@1inch/solidity-utils';
import { Contract, Signer } from 'ethers';
import { TestMerkleDropData } from '../../fixtures/test-data';
const hre = require('hardhat');
const { ethers } = hre;

interface MerkleDropBehaviorConfig {
    walletsCount: number;
    initContracts: () => Promise<{ token: Contract; drop: Contract }>;
    functions: {
        makeDrop: (
            token: Contract,
            drop: Contract,
            allWallets: Signer[],
            params: { amounts: bigint[]; deposit: bigint }
        ) => Promise<TestMerkleDropData>;
    };
    makeDropParams: {
        amounts: bigint[];
        deposit: bigint;
    };
}

export function shouldBehaveLikeMerkleDropFor4WalletsWithBalances1234 ({
    walletsCount,
    initContracts,
    functions: { makeDrop },
    makeDropParams,
}: MerkleDropBehaviorConfig) {
    describe('Single drop for wallets', function () {
        async function deployContractsFixture () {
            const wallets = await ethers.getSigners();

            const { token, drop } = await initContracts();
            const params = await makeDrop(token, drop, wallets, makeDropParams);

            return {
                contracts: { drop },
                other: { params },
            };
        }

        for (let i = 0; i < walletsCount; i++) {
            describe(`Wallet ${i + 1}`, function () {
                it('should succeed to claim', async function () {
                    const {
                        contracts: { drop },
                        other: { params },
                    } = await loadFixture(deployContractsFixture);

                    const walletAddress = await params.wallets[i].getAddress();

                    await expect(
                        await drop.claim(await params.wallets[i].getAddress(), makeDropParams.amounts[i], params.root, params.proofs[i]),
                    ).to.emit(drop, 'Claimed').withArgs(walletAddress, makeDropParams.amounts[i].toString());
                });

                it('should fail to claim second time', async function () {
                    const {
                        contracts: { drop },
                        other: { params },
                    } = await loadFixture(deployContractsFixture);

                    await drop.claim(await params.wallets[i].getAddress(), makeDropParams.amounts[i], params.root, params.proofs[i]);

                    await expect(
                        drop.claim(await params.wallets[i].getAddress(), makeDropParams.amounts[i], params.root, params.proofs[i]),
                    ).to.be.revertedWithCustomError(drop, 'NothingToClaim');
                });
            });
        }
    });
}
