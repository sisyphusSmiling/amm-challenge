import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { getAddress, isAddress } from 'ethers';
import { TreeJson } from './tree';

export interface ValidationResult {
    rule: string;
    passed: boolean;
    message: string;
}

export const MAX_UINT256 = 2n ** 256n - 1n;

export const SUPPORTED_FORMATS = new Set(['sway-merkle-tree-v1']);

export interface ValidateOptions {
    expectedFormat?: string;
}

export function validateTreeJson (doc: TreeJson, previousDoc?: TreeJson, options?: ValidateOptions): ValidationResult[] {
    const results: ValidationResult[] = [];

    // Rule 0: Format check
    const expectedFormat = options?.expectedFormat;
    if (expectedFormat) {
        if (doc.format !== expectedFormat) {
            return [{ rule: 'format', passed: false, message: `Expected format '${expectedFormat}', got '${doc.format}'` }];
        }
    } else if (!SUPPORTED_FORMATS.has(doc.format)) {
        return [{ rule: 'format', passed: false, message: `Unsupported format: '${doc.format}'. Supported: ${[...SUPPORTED_FORMATS].join(', ')}` }];
    }

    // Rule 0.1: generatedAt must be a parseable date string
    if (isNaN(Date.parse(doc.generatedAt))) {
        return [{ rule: 'generated-at', passed: false, message: `generatedAt is not a valid date string: '${doc.generatedAt}'` }];
    }

    // Rule 0.5: Non-empty guard
    if (Object.keys(doc.proofs).length === 0) {
        return [{ rule: 'non-empty', passed: false, message: 'Tree has no entries' }];
    }

    // Rule 1: Root integrity — rebuild tree and compare root
    try {
        const values: [string, bigint][] = Object.entries(doc.proofs).map(([addr, p]) => [addr, BigInt(p.cumulativeAmount)]);
        const tree = StandardMerkleTree.of(values, ['address', 'uint256']);
        const matches = tree.root === doc.root;
        results.push({
            rule: 'root-integrity',
            passed: matches,
            message: matches ? 'Root matches rebuilt tree' : `Root mismatch: expected ${tree.root}, got ${doc.root}`,
        });
    } catch (e) {
        results.push({
            rule: 'root-integrity',
            passed: false,
            message: `Failed to rebuild tree: ${e}`,
        });
    }

    // Rule 2: Proof coverage — every entry has a proof
    const allHaveProofs = Object.values(doc.proofs).every(p =>
        Array.isArray(p.proof) && (Object.keys(doc.proofs).length <= 1 || p.proof.length > 0),
    );
    results.push({
        rule: 'proof-coverage',
        passed: allHaveProofs,
        message: allHaveProofs ? 'All entries have proofs' : 'Some entries missing proofs',
    });

    // Rule 3: Proof validity — each proof verifies against root
    let allValid = true;
    let invalidCount = 0;
    for (const [address, entry] of Object.entries(doc.proofs)) {
        try {
            if (!Array.isArray(entry.proof)) {
                allValid = false;
                invalidCount++;
                continue;
            }
            const amt = BigInt(entry.cumulativeAmount);
            if (amt < 0n) {
                allValid = false;
                invalidCount++;
                continue;
            }
            const valid = StandardMerkleTree.verify(
                doc.root,
                ['address', 'uint256'],
                [address, amt],
                entry.proof,
            );
            if (!valid) {
                allValid = false;
                invalidCount++;
            }
        } catch {
            allValid = false;
            invalidCount++;
        }
    }
    results.push({
        rule: 'proof-validity',
        passed: allValid,
        message: allValid ? 'All proofs verify' : `${invalidCount} proofs failed verification`,
    });

    // Rule 4: Leaf count
    const proofsCount = Object.keys(doc.proofs).length;
    const countMatches = doc.leafCount === proofsCount;
    results.push({
        rule: 'leaf-count',
        passed: countMatches,
        message: countMatches ? `Leaf count matches: ${doc.leafCount}` : `leafCount ${doc.leafCount} != proofs length ${proofsCount}`,
    });

    // Rule 5: Distribution total
    try {
        const computedTotal = Object.values(doc.proofs).reduce((sum, p) => sum + BigInt(p.cumulativeAmount), 0n);
        if (computedTotal < 0n) {
            results.push({
                rule: 'distribution-total',
                passed: false,
                message: `Computed total is negative: ${computedTotal}`,
            });
        } else if (computedTotal > MAX_UINT256) {
            results.push({
                rule: 'distribution-total',
                passed: false,
                message: `Total ${computedTotal} exceeds uint256 max`,
            });
        } else {
            const totalMatches = computedTotal.toString() === doc.totalDistributed;
            results.push({
                rule: 'distribution-total',
                passed: totalMatches,
                message: totalMatches ? `Total matches: ${doc.totalDistributed}` : `Computed ${computedTotal} != declared ${doc.totalDistributed}`,
            });
        }
    } catch {
        results.push({
            rule: 'distribution-total',
            passed: false,
            message: 'Failed to compute total: invalid amount values',
        });
    }

    // Rule 6: Address format (EIP-55 checksummed)
    let allChecksummed = true;
    const badAddresses: string[] = [];
    for (const addr of Object.keys(doc.proofs)) {
        if (!isAddress(addr)) {
            allChecksummed = false;
            badAddresses.push(addr);
        } else {
            try {
                const checksummed = getAddress(addr);
                if (checksummed !== addr) {
                    allChecksummed = false;
                    badAddresses.push(addr);
                }
            } catch {
                allChecksummed = false;
                badAddresses.push(addr);
            }
        }
    }
    results.push({
        rule: 'address-format',
        passed: allChecksummed,
        message: allChecksummed ? 'All addresses are EIP-55 checksummed' : `${badAddresses.length} addresses not EIP-55: ${badAddresses.slice(0, 3).join(', ')}${badAddresses.length > 3 ? '...' : ''}`,
    });

    // Rule 7: Amount format (valid uint256, non-negative)
    let allValidAmounts = true;
    let invalidAmountCount = 0;
    for (const entry of Object.values(doc.proofs)) {
        try {
            const amt = BigInt(entry.cumulativeAmount);
            if (amt < 0n) {
                allValidAmounts = false;
                invalidAmountCount++;
            }
        } catch {
            allValidAmounts = false;
            invalidAmountCount++;
        }
    }
    results.push({
        rule: 'amount-format',
        passed: allValidAmounts,
        message: allValidAmounts ? 'All amounts are valid uint256' : `${invalidAmountCount} amounts are invalid`,
    });

    // Rule 8: Cross-epoch monotonicity
    if (previousDoc) {
        try {
            const prevMap = new Map<string, bigint>();
            for (const [addr, entry] of Object.entries(previousDoc.proofs)) {
                prevMap.set(getAddress(addr), BigInt(entry.cumulativeAmount));
            }

            let monotonic = true;
            const violations: string[] = [];
            for (const [addr, entry] of Object.entries(doc.proofs)) {
                const prevAmount = prevMap.get(getAddress(addr));
                if (prevAmount !== undefined && BigInt(entry.cumulativeAmount) < prevAmount) {
                    monotonic = false;
                    violations.push(addr);
                }
            }
            results.push({
                rule: 'cross-epoch-monotonicity',
                passed: monotonic,
                message: monotonic
                    ? 'All amounts are monotonically increasing from previous epoch'
                    : `${violations.length} addresses decreased: ${violations.slice(0, 3).join(', ')}${violations.length > 3 ? '...' : ''}`,
            });
        } catch (e) {
            results.push({
                rule: 'cross-epoch-monotonicity',
                passed: false,
                message: `Failed: ${e}`,
            });
            return results;
        }
    } else {
        results.push({
            rule: 'cross-epoch-monotonicity',
            passed: true,
            message: 'No previous document provided (skipped)',
        });
    }

    // Rule 9: Leaf index integrity — values must be the set {0, 1, …, leafCount-1}
    const leafIndices = Object.values(doc.proofs).map(p => p.leafIndex);
    const sortedIndices = [...leafIndices].sort((a, b) => a - b);
    const leafIndexValid = sortedIndices.length === doc.leafCount &&
        sortedIndices.every((v, i) => v === i);
    results.push({
        rule: 'leaf-index-integrity',
        passed: leafIndexValid,
        message: leafIndexValid
            ? `All leafIndex values are in range [0, ${doc.leafCount - 1}] with no duplicates`
            : 'leafIndex values are not a valid sequential range starting at 0',
    });

    return results;
}
