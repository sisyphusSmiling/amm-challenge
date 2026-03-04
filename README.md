# Merkle Distribution

[![Build Status](https://github.com/Manifest-Global-Inc/merkle-distribution/actions/workflows/test.yml/badge.svg)](https://github.com/Manifest-Global-Inc/merkle-distribution/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Gas-efficient cumulative merkle tree token distributions using the `sway-merkle-tree-v1` format. Built on OpenZeppelin's `StandardMerkleTree` with double-hash leaf encoding.

## Overview

The Merkle Distribution project provides an efficient mechanism for distributing tokens to multiple recipients using cumulative merkle trees. Each new merkle root replaces the previous one and contains cumulative balances, preventing double-claiming across epochs.

## Features

- Cumulative merkle drops with updateable roots and monotonic distribution tracking
- `sway-merkle-tree-v1` JSON format for portable tree serialization
- 8-rule validation suite: root integrity, proof coverage/validity, leaf count, distribution total, address format, amount format, cross-epoch monotonicity
- CLI for tree generation and validation
- Multi-chain support: Base, Base Sepolia, Hardhat

## Installation

```bash
yarn install
npx hardhat compile
```

## Contract: CumulativeMerkleDrop

Each new merkle tree root replaces the previous one and contains cumulative balances. Uses `Ownable2Step` for safe ownership transfer and tracks `totalDistributed` to prevent decreasing distributions.

Key methods:
- `setMerkleRoot(bytes32 merkleRoot_, uint256 newTotalDistributed)` -- owner sets new root
- `claim(address account, uint256 cumulativeAmount, bytes32 expectedMerkleRoot, bytes32[] calldata merkleProof)` -- recipients claim tokens

## CLI Usage

### Generate a tree

```bash
yarn generate <input-file> [-o output.json]
```

Input file can be JSON (array of `{address, cumulativeAmount}`) or CSV (header row + `address,amount` rows).

```bash
# From JSON
yarn generate distributions/epoch-1.json -o tree.json

# From CSV
yarn generate distributions/epoch-1.csv -o tree.json
```

### Validate a tree

```bash
yarn validate <tree.json> [--previous <previous-tree.json>]
```

Runs all 8 validation rules. Pass `--previous` to check cross-epoch monotonicity.

```bash
yarn validate tree.json --previous previous-tree.json
```

## Hardhat Tasks

### Deploy

```bash
yarn deploy <network>
```

### Set merkle root from tree.json

```bash
npx hardhat set-root --network <network> --tree <path-to-tree.json> --v <version>
```

### Verify deployment on Etherscan

```bash
npx hardhat verify-deployment --network <network> --v <version>
```

## Development

### Requirements

- Node.js >= 18.0.0
- Yarn 1.x

### CI Checks

All PRs run four CI jobs that must pass before merge:

- **lint** -- Solidity (solhint) and TypeScript (eslint)
- **typecheck** -- `tsc --noEmit` with strict mode
- **test** -- Hardhat test suite (contract + unit tests)
- **coverage** -- Solidity coverage reported to Codecov

### Project Structure

```
merkle-distribution/
  contracts/              # Solidity contracts
    CumulativeMerkleDrop.sol
    interfaces/
  src/
    cli/                  # CLI entry point
    config/               # Chain configuration
    lib/                  # Core libraries (merkle, tree, validate)
    tasks/                # Hardhat task implementations
    types/                # TypeScript types
  test/
    contracts/            # Contract tests + behaviors
    unit/                 # Unit tests (lib, config)
    fixtures/             # Test data
  deploy/                 # Deployment scripts
```

### Testing

```bash
yarn test               # All tests
yarn test:contracts     # Contract tests only
yarn test:unit          # Unit tests only
yarn test:coverage      # Coverage report
```

### Linting

```bash
yarn lint               # All linters
yarn lint:fix           # Auto-fix
```

## sway-merkle-tree-v1 Format

```json
{
  "format": "sway-merkle-tree-v1",
  "root": "0x...",
  "totalDistributed": "1000000000000000000",
  "leafCount": 3,
  "proofs": [
    {
      "address": "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
      "cumulativeAmount": "500000000000000000",
      "proof": ["0x...", "0x..."]
    }
  ]
}
```

## Networks

- Base (8453)
- Base Sepolia (84532)
- Hardhat (31337)

## License

MIT -- see [LICENSE.md](LICENSE.md).

## Acknowledgments

- Forked from [1inch/merkle-distribution](https://github.com/1inch/merkle-distribution) and adapted for cumulative merkle drops with the `sway-merkle-tree-v1` format
- Uses [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) and [OpenZeppelin Merkle Tree](https://github.com/OpenZeppelin/merkle-tree)
