// Persistent JSON report writer.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { HealthReport } from '../types.ts';

export async function writeJsonReport(report: HealthReport, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(report, null, 2));
}
