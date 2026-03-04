import { deployAndGetContract } from '@1inch/solidity-utils';
import type { DeployFunction } from 'hardhat-deploy/types';
import { getTokenAddress } from '../src/config';

const func: DeployFunction = async ({ deployments, getNamedAccounts, getChainId }) => {
    const chainId = parseInt(await getChainId());
    console.log('running deploy script');
    console.log('network id ', chainId);

    const { deployer } = await getNamedAccounts();
    if (!deployer) throw new Error('deployer account not configured');

    const tokenAddress = getTokenAddress(chainId);
    if (!tokenAddress) throw new Error(`No token address configured for chain ${chainId}`);

    const args: string[] = [tokenAddress, deployer];

    const cumulativeMerkleDrop = await deployAndGetContract({
        contractName: 'CumulativeMerkleDrop',
        constructorArgs: args,
        deployments,
        deployer,
    });

    console.log('CumulativeMerkleDrop deployed to:', await cumulativeMerkleDrop.getAddress());
};

func.skip = async () => true;
func.tags = ['CumulativeMerkleDrop'];

module.exports = func;
