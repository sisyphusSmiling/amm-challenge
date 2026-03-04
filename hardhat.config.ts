import '@nomicfoundation/hardhat-verify';
import '@nomicfoundation/hardhat-ethers';
import '@nomicfoundation/hardhat-chai-matchers';
import 'hardhat-dependency-compiler';
import 'hardhat-deploy';
import 'hardhat-gas-reporter';
import 'solidity-coverage';
import 'dotenv/config';
import { task, HardhatUserConfig } from 'hardhat/config';
import { Networks, getNetwork } from '@1inch/solidity-utils/hardhat-setup';
import { type TaskHRE, verifyDeploymentTask, setRootTask } from './src/tasks/hardhat-tasks';

const { networks, etherscan } = new Networks().registerAll();

task('verify-deployment', 'Verify a deployed CumulativeMerkleDrop contract on Etherscan')
    .addParam('v', 'Deployment version')
    .setAction(async (taskArgs, hre) => {
        await verifyDeploymentTask(hre as unknown as TaskHRE, taskArgs.v);
    });

task('set-root', 'Set merkle root from a tree.json file')
    .addParam('tree', 'Path to tree.json')
    .addParam('v', 'Deployment version')
    .setAction(async (taskArgs, hre) => {
        await setRootTask(hre as unknown as TaskHRE, taskArgs.tree, taskArgs.v);
    });

const config: HardhatUserConfig = {
    etherscan,
    solidity: {
        settings: {
            optimizer: {
                enabled: true,
                runs: 1000000,
            },
            evmVersion: (networks[getNetwork()] as { hardfork?: string })?.hardfork || 'shanghai',
        },
        version: '0.8.23',
    },
    namedAccounts: {
        deployer: {
            default: 0,
        },
    },
    networks,
    dependencyCompiler: {
        paths: [
            '@1inch/solidity-utils/contracts/mocks/TokenMock.sol',
        ],
    },
};

export default config;
