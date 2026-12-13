import { readFileSync } from 'node:fs';
import path from 'node:path';

/** API version from package.json (read once; the app always runs from the project root). */
function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')) as {
      version?: unknown;
    };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

export const appVersion = readVersion();
