import readline from 'node:readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

console.log('READY_FOR_INPUT');

rl.on('line', (line) => {
  const trimmed = line.trim();
  console.log(`ECHO:${trimmed}`);
  if (trimmed === 'y' || trimmed === 'yes') {
    console.log('CONFIRMED');
    process.exit(0);
  } else if (trimmed === 'n' || trimmed === 'no') {
    console.log('ABORTED');
    process.exit(1);
  } else {
    console.log(`CUSTOM:${trimmed}`);
    process.exit(0);
  }
});
