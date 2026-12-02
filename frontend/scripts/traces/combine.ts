import { readdirSync, readFileSync } from 'node:fs';
import type { CallRecord } from './runtime.ts';
// Merges the per-worker files written by runtime.ts: { version, states: {sha1: state}, calls: [...] }.
export function combine(dir: string) {
  const states: Record<string, unknown> = {}, calls: CallRecord[] = [];
  for (const f of readdirSync(dir).sort()) {
    for (const line of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
      if (!line) continue;
      const x = JSON.parse(line);
      if (f.startsWith('states-')) states[x.h] = JSON.parse(x.json);
      else calls.push(x);
    }
  }
  return { version: 1, states, calls };
}
