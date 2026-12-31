import readline from 'node:readline/promises';

export async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

/** Read a secret: hidden on a terminal, or from a pipe. */
export async function askHidden(question: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    let text = '';
    for await (const chunk of stdin) text += chunk;
    return text.trim();
  }
  stdin.setRawMode(true); // before asking, so that even a fast paste is hidden
  stderr.write(question);
  stdin.setEncoding('utf8');
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const done = (fn: () => void) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
      fn();
    };
    const onData = (chunk: string) => {
      for (const c of chunk.replace(/\x1b\[20[01]~/g, '')) { // bracketed-paste markers
        if (c === '\r' || c === '\n') return done(() => resolve(value.trim()));
        if (c === '\x03' || c === '\x04') return done(() => reject(new Error('Cancelled.')));
        if (c === '\x7f' || c === '\b') value = value.slice(0, -1);
        else if (c >= ' ') value += c;
      }
    };
    stdin.on('data', onData);
  });
}
