import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The original Xplorer publishes its own releases. Installing one of them would
// replace this fork, so the updater stays off until the fork has its own.
const root = resolve(__dirname, '../../../../..');

describe('self-update', () => {
  it.each([
    ['apps/client/src/App.tsx', 'UpdateBanner'],
    ['apps/src-tauri/src/main.rs', 'tauri_plugin_updater'],
    ['apps/src-tauri/capabilities/default.json', 'updater:'],
    ['apps/src-tauri/tauri.conf.json', '"updater"'],
  ])('is not set up in %s', (file, marker) => {
    expect(readFileSync(resolve(root, file), 'utf8')).not.toContain(marker);
  });
});
