#!/usr/bin/env node
import { runCli } from '../src/cli.ts';

runCli(process.argv.slice(2)).catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`\x1b[31m[scriptdeck error]\x1b[0m ${msg}`);
  process.exit(1);
});
