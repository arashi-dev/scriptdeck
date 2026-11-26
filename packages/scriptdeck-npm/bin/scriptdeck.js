#!/usr/bin/env node
import { runBootstrap } from '../src/index.js';

runBootstrap(process.argv.slice(2)).catch((err) => {
  console.error(`\x1b[31m[scriptdeck error]\x1b[0m ${err.message}`);
  process.exit(1);
});
