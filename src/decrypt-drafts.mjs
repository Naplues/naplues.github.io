// Decrypts assets/js/private-drafts.data.js back into resources/drafts.private.html.
//
// Usage:
//   DRAFTS_PASSPHRASE='your secret' node src/decrypt-drafts.mjs
//   node src/decrypt-drafts.mjs            # prompts for the passphrase (muted)
//
// Writes the plaintext to resources/drafts.private.html (gitignored — never committed),
// overwriting it if it already exists.
//
// Uses the Web Crypto API — the same primitives the browser uses at #drafts — so this
// decrypt is guaranteed compatible with src/encrypt-drafts.mjs. The passphrase is never
// written to disk; it comes from the env var or the interactive prompt and is used only
// in memory.

import { webcrypto } from 'node:crypto';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { subtle } = webcrypto;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_PATH = path.join(ROOT, 'assets', 'js', 'private-drafts.data.js');
const OUTPUT_PATH = path.join(ROOT, 'resources', 'drafts.private.html');

function fromB64(b64) {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function readPassphrase() {
  if (process.env.DRAFTS_PASSPHRASE) return Promise.resolve(process.env.DRAFTS_PASSPHRASE);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let prompted = false;
    // Mute echoed characters, but still show the prompt and the final newline.
    rl._writeToOutput = (chunk) => {
      if (!prompted) { process.stdout.write(chunk); prompted = true; return; }
      if (/\r?\n/.test(chunk)) process.stdout.write(chunk);
    };
    rl.question('Passphrase: ', (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    rl.on('SIGINT', () => { process.stdout.write('\n'); process.exit(1); });
  });
}

async function decrypt(data, passphrase) {
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const aesKey = await subtle.deriveKey(
    { name: 'PBKDF2', salt: fromB64(data.salt), iterations: data.iters, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const ptBuf = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(data.iv) }, aesKey, fromB64(data.ct));
  return new TextDecoder().decode(new Uint8Array(ptBuf));
}

async function main() {
  if (!fs.existsSync(DATA_PATH)) {
    console.error(`Encrypted data not found: ${DATA_PATH}`);
    process.exit(1);
  }
  const m = fs.readFileSync(DATA_PATH, 'utf8').match(/window\.__PRIVATE_DRAFTS__\s*=\s*(\{[\s\S]*?\});/);
  if (!m) {
    console.error(`No window.__PRIVATE_DRAFTS__ payload found in ${DATA_PATH}`);
    process.exit(1);
  }
  const data = JSON.parse(m[1]);
  const passphrase = await readPassphrase();
  if (!passphrase) { console.error('Empty passphrase — aborting.'); process.exit(1); }

  let plaintext;
  try {
    plaintext = await decrypt(data, passphrase);
  } catch {
    console.error('Incorrect passphrase (AES-GCM authentication failed).');
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, plaintext);
  console.log(`Decrypted ${Buffer.byteLength(plaintext)} bytes -> ${OUTPUT_PATH}`);
  console.log('Edit it, then re-run src/encrypt-drafts.mjs.');
}

main().catch((e) => { console.error(e); process.exit(1); });
