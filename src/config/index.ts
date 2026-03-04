import { Config } from '../types';

export const config: Config = {
    chains: {
        base: {
            id: 8453,
            tokenAddress: '0x0000000000000000000000000000000000000000',
        },
        baseSepolia: {
            id: 84532,
            tokenAddress: '0x0000000000000000000000000000000000000000',
        },
        hardhat: {
            id: 31337,
            tokenAddress: '0x0000000000000000000000000000000000000000',
        },
    },
};

export function getChainConfig (chainId: number): { name: string; config: Config['chains'][string] } | undefined {
    const entry = Object.entries(config.chains).find(([_, chain]) => chain.id === chainId);
    return entry ? { name: entry[0], config: entry[1] } : undefined;
}

export function getTokenAddress (chainId: number): string | undefined {
    const chainConfig = getChainConfig(chainId);
    return chainConfig?.config.tokenAddress;
}
