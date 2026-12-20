import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

import type { z } from 'zod';

import { prisma } from '../lib/prisma.js';
import { createOwner, hasOwner, OwnerInput } from '../modules/admin/create-owner.js';

/**
 * Creates the first owner of the admin panel; everyone else is added there (Staff & roles).
 *   docker compose exec api node dist/cli/create-owner.js
 * The password is asked for and not shown, so it never lands in the shell history.
 */
const say = (text: string) => process.stdout.write(`${text}\n`);

let hidden = false;
const output = new Writable({
  write(chunk: Buffer, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const terminal = createInterface({
  input: process.stdin,
  output,
  terminal: process.stdin.isTTY,
});
const lines = terminal[Symbol.asyncIterator]();
terminal.on('SIGINT', () => {
  say('\nStopped. Nothing was created.');
  process.exit(1);
});

async function ask(label: string, secret = false): Promise<string> {
  process.stdout.write(`${label}: `);
  hidden = secret;
  const line = await lines.next();
  hidden = false;
  if (secret) say('');
  if (line.done) throw new Error('No more input. Nothing was created.');
  return line.value;
}

/** Asks until the answer is valid (at a terminal), or stops at the first mistake (piped input). */
async function askValid<T extends z.ZodType>(
  label: string,
  schema: T,
  secret = false,
): Promise<z.infer<T>> {
  for (;;) {
    const result = schema.safeParse(await ask(label, secret));
    if (result.success) return result.data;
    const message = result.error.issues[0]?.message ?? 'Not valid';
    if (!process.stdin.isTTY) throw new Error(`${label}: ${message}`);
    say(`  ${message}`);
  }
}

async function main(): Promise<void> {
  if (await hasOwner(prisma)) {
    throw new Error('There is already an owner. Sign in to the admin panel to add more staff.');
  }
  const { shape } = OwnerInput;
  const name = await askValid('Name', shape.name);
  const email = await askValid('Email', shape.email);
  const phone = await askValid('Mobile number (sign-in codes go here)', shape.phone);
  const password = await askValid('Password (at least 10 characters)', shape.password, true);
  if ((await ask('Password again', true)) !== password) {
    throw new Error('The passwords are not the same. Nothing was created.');
  }
  await createOwner(prisma, { name, email, phone, password });
  say(`Owner created: ${email}. Sign in at /admin/login.`);
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  terminal.close();
  await prisma.$disconnect();
}
