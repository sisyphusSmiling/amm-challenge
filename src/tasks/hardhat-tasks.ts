import * as fs from 'fs';
import type { HardhatEthersSigner } from '@nomicfoundation/hardhat-ethers/signers';
import type { Contract } from 'ethers';
import { TreeJson } from '../lib/tree';
import { validateTreeJson } from '../lib/validate';

interface DeployedContract {
    address: string;
    args?: unknown[];
    receipt?: { blockNumber?: number };
}

interface TaskEthers {
    getSigner(address: string): Promise<HardhatEthersSigner>;
    Contract: new (address: string, abi: string[], signer: HardhatEthersSigner) => Contract;
    formatUnits(value: bigint, decimals: number): string;
    provider: unknown;
}

export interface TaskHRE {
    deployments: {
        getOrNull: (name: string) => Promise<DeployedContract | null>;
    };
    getNamedAccounts: () => Promise<Record<string, string>>;
    run: (taskName: string, taskArguments?: unknown) => Promise<unknown>;
    ethers: TaskEthers;
    network: { name: string };
}

function callContract<T> (contract: Contract, method: string, ...args: unknown[]): Promise<T> {
    const fn = contract.getFunction(method);
    return fn(...args) as Promise<T>;
}

export async function verifyDeploymentTask (
    hre: TaskHRE,
    version: string,
): Promise<void> {
    const { deployments } = hre;
    const deployed = await deployments.getOrNull(`CumulativeMerkleDrop-${version}`);

    if (!deployed) {
        console.error(`Deployment not found for version: ${version}`);
        return;
    }

    console.log(`Verifying contract for version ${version} at ${deployed.address}...`);
    await hre.run('verify:verify', {
        address: deployed.address,
        constructorArguments: deployed.args,
    });
    console.log('Contract verified.');
}

export async function setRootTask (
    hre: TaskHRE,
    treeJsonPath: string,
    version: string,
): Promise<void> {
    const { deployments, ethers, getNamedAccounts } = hre;

    const deployed = await deployments.getOrNull(`CumulativeMerkleDrop-${version}`);
    if (!deployed) {
        console.error(`Deployment not found for version: ${version}`);
        return;
    }

    const doc: TreeJson = JSON.parse(fs.readFileSync(treeJsonPath, 'utf-8'));

    const results = validateTreeJson(doc);
    const failures = results.filter(r => !r.passed);
    if (failures.length > 0) {
        console.error('Tree validation failed:');
        for (const f of failures) console.error(`  [FAIL] ${f.rule}: ${f.message}`);
        return;
    }

    const { deployer } = await getNamedAccounts();
    if (!deployer) throw new Error('deployer account not configured');
    const signer = await ethers.getSigner(deployer);

    const abi = [
        'function setMerkleRoot(bytes32 merkleRoot_, uint256 newTotalDistributed) external',
        'function merkleRoot() external view returns (bytes32)',
        'function totalDistributed() external view returns (uint256)',
    ];
    const contract = new ethers.Contract(deployed.address, abi, signer);

    console.log(`Setting root on ${deployed.address}...`);
    console.log(`  Root: ${doc.root}`);
    console.log(`  Total distributed: ${doc.totalDistributed}`);

    const tx = await callContract<{ wait: () => Promise<void>; hash: string }>(
        contract, 'setMerkleRoot', doc.root, BigInt(doc.totalDistributed),
    );
    await tx.wait();
    console.log(`Root set. TX: ${tx.hash}`);
}

