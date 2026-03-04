import { expect } from 'chai';
import {
    config,
    getChainConfig,
    getTokenAddress,
} from '../../../src/config';

describe('Config Module', () => {
    describe('chains configuration', () => {
        it('should have Base configuration', () => {
            expect(config.chains.base).to.exist;
            expect(config.chains.base.id).to.equal(8453);
            expect(config.chains.base.tokenAddress).to.match(/^0x[a-fA-F0-9]{40}$/);
        });

        it('should have Base Sepolia configuration', () => {
            expect(config.chains.baseSepolia).to.exist;
            expect(config.chains.baseSepolia.id).to.equal(84532);
            expect(config.chains.baseSepolia.tokenAddress).to.match(/^0x[a-fA-F0-9]{40}$/);
        });

        it('should have Hardhat configuration', () => {
            expect(config.chains.hardhat).to.exist;
            expect(config.chains.hardhat.id).to.equal(31337);
            expect(config.chains.hardhat.tokenAddress).to.match(/^0x[a-fA-F0-9]{40}$/);
        });
    });

    describe('getChainConfig', () => {
        it('should return config for Base', () => {
            const result = getChainConfig(8453);
            expect(result).to.exist;
            expect(result?.name).to.equal('base');
            expect(result?.config).to.deep.equal(config.chains.base);
        });

        it('should return config for Base Sepolia', () => {
            const result = getChainConfig(84532);
            expect(result).to.exist;
            expect(result?.name).to.equal('baseSepolia');
            expect(result?.config).to.deep.equal(config.chains.baseSepolia);
        });

        it('should return config for Hardhat', () => {
            const result = getChainConfig(31337);
            expect(result).to.exist;
            expect(result?.name).to.equal('hardhat');
            expect(result?.config).to.deep.equal(config.chains.hardhat);
        });

        it('should return undefined for unknown chain', () => {
            const result = getChainConfig(999);
            expect(result).to.be.undefined;
        });
    });

    describe('getTokenAddress', () => {
        it('should return token address for Base', () => {
            const address = getTokenAddress(8453);
            expect(address).to.equal(config.chains.base.tokenAddress);
        });

        it('should return token address for Base Sepolia', () => {
            const address = getTokenAddress(84532);
            expect(address).to.equal(config.chains.baseSepolia.tokenAddress);
        });

        it('should return token address for Hardhat', () => {
            const address = getTokenAddress(31337);
            expect(address).to.equal(config.chains.hardhat.tokenAddress);
        });

        it('should return undefined for unknown chain', () => {
            const address = getTokenAddress(999);
            expect(address).to.be.undefined;
        });
    });
});
