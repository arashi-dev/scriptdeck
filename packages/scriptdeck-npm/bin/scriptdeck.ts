#!/usr/bin/env node
import { runBootstrap } from '../src/index.ts';

runBootstrap(process.argv.slice(2)).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\x1b[31m[scriptdeck error]\x1b[0m ${message}`);
  process.exit(1);
});
