import { StandardMerkleTree } from '@openzeppelin/merkle-tree';

export function createMerkleDrop (addresses: string[], amounts: bigint[]): { root: string; proofs: string[][] } {
    if (addresses.length === 0) throw new Error('Empty distribution');
    if (addresses.length !== amounts.length) throw new Error('Addresses/amounts length mismatch');
    const values: [string, bigint][] = addresses.map((addr, i) => {
        const amount = amounts[i];
        if (amount === undefined) throw new Error(`Missing amount at index ${i}`);
        return [addr, amount];
    });
    const tree = StandardMerkleTree.of(values, ['address', 'uint256']);
    const root = tree.root;
    const proofs = values.map((_, i) => tree.getProof(i));
    return { root, proofs };
}

export function verifyMerkleProof (root: string, leafEncoding: ['address', 'uint256'], leaf: [string, bigint], proof: string[]): boolean {
    return StandardMerkleTree.verify(root, leafEncoding, leaf, proof);
}

export function calculateMerkleHeight (leafCount: number): number {
    if (leafCount <= 0) throw new Error('leafCount must be positive');
    if (leafCount === 1) return 0;
    return Math.ceil(Math.log2(leafCount));
}
