import * as fs from 'fs';
import * as path from 'path';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { getAddress, isAddress } from 'ethers';

const MAX_UINT256 = 2n ** 256n - 1n;

export interface ProofEntry {
    cumulativeAmount: string;
    proof: string[];
    leafIndex: number;
}

export interface TreeJson {
    format: 'sway-merkle-tree-v1';
    generatedAt: string;           // ISO 8601 timestamp
    root: string;
    totalDistributed: string;
    leafCount: number;
    proofs: Record<string, ProofEntry>;  // key = checksummed address
}

export interface DistributionEntry {
    address: string;
    cumulativeAmount: string;
}

export function generateTreeJson (values: [string, bigint][]): TreeJson {
    if (values.length === 0) throw new Error('Cannot generate tree from empty input');
    const seen = new Set<string>();
    for (const [addr, amt] of values) {
        if (!isAddress(addr)) throw new Error(`Invalid address: ${addr}`);
        if (amt <= 0n) throw new Error(`Amount must be positive for ${addr}`);
        if (amt > MAX_UINT256) throw new Error(`Amount overflow for ${addr}: exceeds uint256 max`);
        const normalized = getAddress(addr);
        if (seen.has(normalized)) throw new Error(`Duplicate address: ${normalized}`);
        seen.add(normalized);
    }

    const tree = StandardMerkleTree.of(values, ['address', 'uint256']);

    const proofs: Record<string, ProofEntry> = {};
    values.forEach((value, i) => {
        const addr = getAddress(value[0]);
        proofs[addr] = {
            cumulativeAmount: value[1].toString(),
            proof: tree.getProof(i),
            leafIndex: i,
        };
    });

    const totalDistributed = values.reduce((sum, v) => sum + v[1], 0n);

    return {
        format: 'sway-merkle-tree-v1',
        generatedAt: new Date().toISOString(),
        root: tree.root,
        totalDistributed: totalDistributed.toString(),
        leafCount: values.length,
        proofs,
    };
}

export function loadDistributionInput (filePath: string): [string, bigint][] {
    const ext = path.extname(filePath).toLowerCase();
    const content = fs.readFileSync(filePath, 'utf-8');

    if (ext === '.json') {
        const data = JSON.parse(content) as DistributionEntry[];
        return data.map(entry => [entry.address, BigInt(entry.cumulativeAmount)]);
    }

    if (ext === '.csv') {
        const lines = content.trim().split('\n');
        // Skip header row
        return lines.slice(1).map(line => {
            const parts = line.split(',').map(s => s.trim());
            const address = parts[0];
            const amount = parts[1];
            if (!address || !amount) throw new Error(`Invalid CSV line: ${line}`);
            return [address, BigInt(amount)] as [string, bigint];
        });
    }

    throw new Error(`Unsupported file format: ${ext}. Use .json or .csv`);
}
