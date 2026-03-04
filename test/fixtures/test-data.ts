import { Signer } from 'ethers';

export interface MerkleDropData {
    root: string;
    proofs: string[][];
}

export interface TestMerkleDropData extends MerkleDropData {
    wallets: Signer[];
}

export const testWallets = [
    {
        privateKey: '0000000000000000000000000000000000000000000000000000000000000001',
        address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf',
    },
    {
        privateKey: '0000000000000000000000000000000000000000000000000000000000000002',
        address: '0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF',
    },
    {
        privateKey: '0000000000000000000000000000000000000000000000000000000000000003',
        address: '0x6813Eb9362372EEF6200f3b1dbC3f819671cBA69',
    },
];

export const testAmounts = [
    BigInt('1000000000000000000'), // 1 ether
    BigInt('2000000000000000000'), // 2 ether
    BigInt('3000000000000000000'), // 3 ether
];
