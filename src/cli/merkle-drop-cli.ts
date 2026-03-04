#!/usr/bin/env node

import * as fs from 'fs';
import { Command } from 'commander';
import { generateTreeJson, loadDistributionInput, TreeJson } from '../lib/tree';
import { validateTreeJson } from '../lib/validate';

const program = new Command();

program
    .name('sway-merkle-drop-cli')
    .description('CLI tool for generating and validating merkle distribution trees')
    .version('0.1.0');

program
    .command('generate')
    .description('Generate a sway-merkle-tree-v1 tree.json from input data')
    .argument('<input-file>', 'Path to input file (JSON or CSV)')
    .option('-o, --output <path>', 'Output file path', 'tree.json')
    .action((inputFile: string, options: { output: string }) => {
        try {
            const values = loadDistributionInput(inputFile);
            console.log(`Loaded ${values.length} entries from ${inputFile}`);

            const treeJson = generateTreeJson(values);
            fs.writeFileSync(options.output, JSON.stringify(treeJson, null, 2));
            console.log(`Tree written to ${options.output}`);
            console.log(`Root: ${treeJson.root}`);
            console.log(`Total distributed: ${treeJson.totalDistributed}`);
            console.log(`Leaf count: ${treeJson.leafCount}`);
        } catch (err) {
            console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
            process.exit(1);
        }
    });

program
    .command('validate')
    .description('Validate a sway-merkle-tree-v1 tree.json')
    .argument('<tree-file>', 'Path to tree.json')
    .option('--previous <path>', 'Path to previous tree.json for cross-epoch validation')
    .action((treeFile: string, options: { previous?: string }) => {
        try {
            const doc: TreeJson = JSON.parse(fs.readFileSync(treeFile, 'utf-8'));
            let previousDoc: TreeJson | undefined;
            if (options.previous) {
                previousDoc = JSON.parse(fs.readFileSync(options.previous, 'utf-8'));
            }

            console.log(`Validating ${treeFile}...`);
            const results = validateTreeJson(doc, previousDoc);

            let allPassed = true;
            for (const result of results) {
                const icon = result.passed ? 'PASS' : 'FAIL';
                console.log(`  [${icon}] ${result.rule}: ${result.message}`);
                if (!result.passed) allPassed = false;
            }

            if (allPassed) {
                console.log('\nAll validation rules passed.');
            } else {
                console.log('\nSome validation rules failed.');
                process.exit(1);
            }
        } catch (err) {
            console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
            process.exit(1);
        }
    });

program.parse(process.argv);
