import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';

const {
  mockReadTextFile,
  mockGetInstalledExtensions,
  mockActivateExtension,
  mockDeactivateExtension,
} = vi.hoisted(() => ({
  mockReadTextFile: vi.fn(
    (_path: string): Promise<string> => Promise.reject(new Error('file not found')),
  ),
  mockGetInstalledExtensions: vi.fn(() => Promise.resolve([])),
  mockActivateExtension: vi.fn(() => Promise.resolve()),
  mockDeactivateExtension: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    readDirectory: vi.fn(() => Promise.resolve([])),
    readTextFile: mockReadTextFile,
    readBinaryFile: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
    fileExists: vi.fn(() => Promise.resolve(false)),
    getInstalledExtensions: mockGetInstalledExtensions,
    activateExtension: mockActivateExtension,
    deactivateExtension: mockDeactivateExtension,
    getExtensionStorage: vi.fn(() => Promise.resolve(null)),
    setExtensionStorage: vi.fn(() => Promise.resolve()),
    deleteExtensionStorage: vi.fn(() => Promise.resolve()),
    nativePluginInvoke: vi.fn(() => Promise.resolve(null)),
    registerExtensionShortcut: vi.fn(() => Promise.resolve()),
    unregisterExtensionShortcuts: vi.fn(() => Promise.resolve()),
    agentWriteFileWithPermission: vi.fn(() => Promise.resolve()),
  },
  FileEntry: {},
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => Promise.resolve(null)),
  convertFileSrc: vi.fn((path: string) => `asset://localhost/${path}`),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock('@/lib/extension-sandbox', () => ({
  hardenGlobals: vi.fn(),
  verifyExtensionIntegrity: vi.fn(() => Promise.resolve({ valid: true, reason: 'no-checksum' })),
  executeSandboxed: vi.fn((code: string) => {
    try {
      new Function(code)();
    } catch {
      /* sandboxed execution may fail */
    }
  }),
  createExtensionApi: vi.fn(() => ({})),
  requestPermissionApproval: vi.fn(() => Promise.resolve(true)),
  logPermissionViolation: vi.fn(),
}));

// The sandbox makes `<proto>.constructor` read-only on Object/Array/... prototypes.
// In the test worker that breaks vite-node's stack-trace mapping (it assigns
// `obj.constructor`), which kills the worker. Skip just that hardening here.
vi.mock('@/lib/extension-sandbox-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/extension-sandbox-env')>();
  return {
    ...actual,
    createSandboxedEnvironment: (
      ...args: Parameters<typeof actual.createSandboxedEnvironment>
    ): ReturnType<typeof actual.createSandboxedEnvironment> => {
      const realDefineProperty = Object.defineProperty;
      Object.defineProperty = (<T,>(o: T, p: PropertyKey, d: PropertyDescriptor): T =>
        p === 'constructor' ? o : realDefineProperty(o, p, d)) as typeof Object.defineProperty;
      try {
        return actual.createSandboxedEnvironment(...args);
      } finally {
        Object.defineProperty = realDefineProperty;
      }
    },
  };
});

import { extensionHost, type ExtensionPackage } from '@/lib/extension-host';

const createTestPackage = (
  overrides: Partial<ExtensionPackage['manifest']> & { path?: string; is_active?: boolean } = {},
): ExtensionPackage => {
  const { path: pkgPath, is_active, ...manifestOverrides } = overrides;
  const id =
    manifestOverrides.id || `test-ext-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return {
    manifest: {
      id,
      name: manifestOverrides.name || 'Test Extension',
      version: manifestOverrides.version || '1.0.0',
      author: manifestOverrides.author || 'Test Author',
      category: manifestOverrides.category || 'utility',
      ...manifestOverrides,
    },
    path: pkgPath || '/extensions/test-ext',
    is_active: is_active ?? false,
    is_installed: true,
  };
};

// loadExtension probes `<path>/icon.svg` before reading the bundle, so serve the
// bundle by path instead of with one-shot resolved values.
const mockBundle = (code: string) => {
  mockReadTextFile.mockImplementation((path: string) =>
    path.endsWith('/icon.svg') ? Promise.reject(new Error('no icon')) : Promise.resolve(code),
  );
};

/** Load and activate a minimal extension, optionally with manifest contributions. */
const loadActiveExtension = async (
  id: string,
  contributes?: ExtensionPackage['manifest']['contributes'],
) => {
  mockBundle('window.__xplorer_register__({ activate() {}, deactivate() {} });');
  await extensionHost.loadExtension(
    createTestPackage({ id, path: `/extensions/${id}`, contributes }),
  );
  await extensionHost.activateExtension(id);
};

describe('Extension Loading Integration', () => {
  let consoleSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleSpy.mockRestore();
    warnSpy.mockRestore();
    vi.restoreAllMocks();
  });

  describe('Extension Load Lifecycle', () => {
    it('loads an extension and registers it in the extensions map', async () => {
      const bundleCode = `
        window.__xplorer_register__({
          manifest: { id: 'lifecycle-load', name: 'Lifecycle Test', version: '1.0.0', author: 'Test', category: 'utility' },
          activate() {},
          deactivate() {},
        });
      `;
      mockBundle(bundleCode);

      const pkg = createTestPackage({
        id: 'lifecycle-load',
        name: 'Lifecycle Test',
        path: '/extensions/lifecycle-load',
      });
      await extensionHost.loadExtension(pkg);

      const ext = extensionHost.getExtension('lifecycle-load');
      expect(ext).toBeDefined();
      expect(ext!.manifest.id).toBe('lifecycle-load');
      expect(ext!.manifest.name).toBe('Lifecycle Test');
    });

    it('skips re-loading an already loaded extension', async () => {
      const bundleCode = `
        window.__xplorer_register__({
          manifest: { id: 'skip-reload', name: 'Skip Reload', version: '1.0.0', author: 'Test', category: 'utility' },
          activate() {},
          deactivate() {},
        });
      `;
      mockBundle(bundleCode);

      const pkg = createTestPackage({ id: 'skip-reload', path: '/extensions/skip-reload' });
      await extensionHost.loadExtension(pkg);
      mockReadTextFile.mockClear();
      await extensionHost.loadExtension(pkg);

      expect(mockReadTextFile).not.toHaveBeenCalled();
    });

    it('activates an extension and marks it as active', async () => {
      const bundleCode = `
        window.__xplorer_register__({
          manifest: { id: 'act-test', name: 'Activate Test', version: '1.0.0', author: 'Test', category: 'utility' },
          activate() {},
          deactivate() {},
        });
      `;
      mockBundle(bundleCode);

      const pkg = createTestPackage({
        id: 'act-test',
        name: 'Activate Test',
        path: '/extensions/act-test',
      });
      await extensionHost.loadExtension(pkg);

      expect(extensionHost.isExtensionActive('act-test')).toBe(false);
      await extensionHost.activateExtension('act-test');
      expect(extensionHost.isExtensionActive('act-test')).toBe(true);
    });

    it('deactivates an active extension', async () => {
      const bundleCode = `
        window.__xplorer_register__({
          manifest: { id: 'deact-test', name: 'Deactivate Test', version: '1.0.0', author: 'Test', category: 'utility' },
          activate() {},
          deactivate() {},
        });
      `;
      mockBundle(bundleCode);

      const pkg = createTestPackage({ id: 'deact-test', path: '/extensions/deact-test' });
      await extensionHost.loadExtension(pkg);
      await extensionHost.activateExtension('deact-test');
      expect(extensionHost.isExtensionActive('deact-test')).toBe(true);

      await extensionHost.deactivateExtension('deact-test');
      expect(extensionHost.isExtensionActive('deact-test')).toBe(false);
    });

    it('handles extension bundle that fails to read gracefully', async () => {
      mockReadTextFile.mockImplementation(() => Promise.reject(new Error('ENOENT')));

      const pkg = createTestPackage({ id: 'missing-bundle', path: '/extensions/missing' });
      await extensionHost.loadExtension(pkg);

      const ext = extensionHost.getExtension('missing-bundle');
      expect(ext).toBeDefined();
      expect(ext!.isActive).toBe(false);
      expect(ext!.instance).toBeUndefined();
    });
  });

  describe('Sidebar Panel Registration', () => {
    it('registers a manifest-declared sidebar panel in the panel list', async () => {
      const extId = `sidebar-panel-${Date.now()}`;
      const panelId = `${extId}-panel`;
      await loadActiveExtension(extId, {
        panels: [{ id: panelId, title: 'Test Sidebar Panel', location: 'sidebar' }],
      });

      const found = extensionHost.getRegisteredPanels().find((p) => p.id === panelId);
      expect(found).toBeDefined();
      expect(found!.title).toBe('Test Sidebar Panel');
      expect(found!.location).toBe('sidebar');
      expect(found!.extensionId).toBe(extId);
      expect(found!.isBuiltin).toBe(false);
    });

    it('renders a placeholder for a panel whose extension has no render()', async () => {
      const extId = `render-panel-${Date.now()}`;
      const panelId = `${extId}-panel`;
      await loadActiveExtension(extId, {
        panels: [{ id: panelId, title: 'Renderable Panel', location: 'right' }],
      });

      const panel = extensionHost.getPanel(panelId);
      expect(panel).toBeDefined();

      const element = panel!.render({ currentPath: '/test/path' }) as React.ReactElement<{
        children: string;
      }>;
      expect(element.props.children).toBe('Panel: Renderable Panel');
    });

    it('registers a panel with a manifest contributes section', async () => {
      const extId = `panel-contrib-${Date.now()}`;
      const bundleCode = `
        window.__xplorer_register__({
          manifest: {
            id: '${extId}',
            name: 'Panel Contrib',
            version: '1.0.0',
            author: 'Test',
            category: 'panel',
            contributes: {
              panels: [{ id: '${extId}-panel', title: 'Contributed Panel', location: 'right', icon: 'FileText' }]
            }
          },
          activate() {},
          deactivate() {},
        });
      `;
      mockBundle(bundleCode);

      const pkg = createTestPackage({
        id: extId,
        name: 'Panel Contrib',
        category: 'panel',
        path: '/extensions/panel-contrib',
        contributes: {
          panels: [
            {
              id: `${extId}-panel`,
              title: 'Contributed Panel',
              location: 'right',
              icon: 'FileText',
            },
          ],
        },
      });
      await extensionHost.loadExtension(pkg);
      await extensionHost.activateExtension(extId);

      const panel = extensionHost.getPanel(`${extId}-panel`);
      expect(panel).toBeDefined();
      expect(panel!.title).toBe('Contributed Panel');
    });
  });

  describe('Command Registration', () => {
    it('registers and executes a command', async () => {
      const handler = vi.fn().mockReturnValue('command result');
      const cmdId = `test.command.${Date.now()}`;

      const { dispose } = extensionHost.registerCommand(cmdId, handler);

      const result = await extensionHost.executeCommand(cmdId, 'arg1', 'arg2');
      expect(handler).toHaveBeenCalledWith('arg1', 'arg2');
      expect(result).toBe('command result');

      dispose();
    });

    it('disposes a registered command so it no longer executes', async () => {
      const handler = vi.fn();
      const cmdId = `disposable.cmd.${Date.now()}`;

      const { dispose } = extensionHost.registerCommand(cmdId, handler);
      dispose();

      await expect(extensionHost.executeCommand(cmdId)).rejects.toThrow();
      expect(handler).not.toHaveBeenCalled();
    });

    it('handles async command handlers', async () => {
      const cmdId = `async.cmd.${Date.now()}`;
      const handler = vi.fn().mockResolvedValue({ status: 'ok' });

      extensionHost.registerCommand(cmdId, handler);

      const result = await extensionHost.executeCommand(cmdId);
      expect(result).toEqual({ status: 'ok' });
    });
  });

  describe('Preview / Editor Registration', () => {
    it('registers an editor and matches it to file extensions', async () => {
      const extId = `editor-ext-${Date.now()}`;
      // jsdom never executes blob: scripts, so register the instance the way a
      // bundle would: through window.__xplorer_register__.
      (window as unknown as { __xplorer_register__: (ext: unknown) => void }).__xplorer_register__({
        manifest: {
          id: extId,
          name: 'Editor Extension',
          version: '1.0.0',
          author: 'Test',
          category: 'editor',
          contributes: {
            editors: [{ id: `${extId}-editor`, extensions: ['xyz', 'abc'] }],
          },
        },
        activate: () => {},
        deactivate: () => {},
        renderEditor: (props: { filePath: string }) =>
          React.createElement('div', null, `Editor for ${props.filePath}`),
      });
      await vi.waitFor(() => expect(extensionHost.getExtension(extId)).toBeDefined());
      await extensionHost.activateExtension(extId);

      const editor = extensionHost.getEditorForFile('/some/file.xyz');
      expect(editor).toBeDefined();
      expect(editor!.extensions).toContain('xyz');
      const rendered = editor!.render({ filePath: '/some/file.xyz' }) as React.ReactElement<{
        children: string;
      }>;
      expect(rendered.props.children).toBe('Editor for /some/file.xyz');
    });

    it('returns undefined for files with no matching editor', () => {
      const editor = extensionHost.getEditorForFile('/some/file.unknown-extension-xyz');
      expect(editor).toBeUndefined();
    });
  });

  describe('Extension Events', () => {
    it('subscribes to and receives events', () => {
      const callback = vi.fn();
      const eventName = `test.event.${Date.now()}`;

      const { dispose } = extensionHost.onEvent(eventName, callback);
      extensionHost.emitEvent(eventName, 'payload1', 'payload2');

      expect(callback).toHaveBeenCalledWith('payload1', 'payload2');

      dispose();
      extensionHost.emitEvent(eventName, 'should-not-receive');
      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('notifies change listeners when extensions change', () => {
      const changeListener = vi.fn();
      const unsubscribe = extensionHost.onChange(changeListener);

      const extId = `change-notify-${Date.now()}`;
      const first = extensionHost.registerDecorator({ extensionId: extId, decorate: () => null });

      expect(changeListener).toHaveBeenCalled();

      unsubscribe();
      changeListener.mockClear();

      const second = extensionHost.registerDecorator({
        extensionId: `${extId}-2`,
        decorate: () => null,
      });

      expect(changeListener).not.toHaveBeenCalled();
      first.dispose();
      second.dispose();
    });
  });

  describe('Context Menu Registration', () => {
    it('registers context menu items from an active extension', async () => {
      const extId = `ctx-menu-ext-${Date.now()}`;
      await loadActiveExtension(extId);

      const actionFn = vi.fn();
      const { dispose } = extensionHost.registerContextMenuItems(extId, [
        { id: 'test-action', extensionId: extId, label: 'Test Action', action: actionFn },
      ]);

      const items = extensionHost.getContextMenuItems({});
      const found = items.find((item) => item.id === 'test-action');
      expect(found).toBeDefined();
      expect(found!.label).toBe('Test Action');

      found!.action();
      expect(actionFn).toHaveBeenCalled();

      dispose();
    });
  });

  describe('File Decorators', () => {
    it('registers a decorator and retrieves file decorations', async () => {
      const extId = `decorator-ext-${Date.now()}`;
      await loadActiveExtension(extId);

      extensionHost.registerDecorator({
        extensionId: extId,
        decorate: (file) => {
          if (file.name.endsWith('.ts')) {
            return { badge: 'TS', badgeColor: '#3178c6', tooltip: 'TypeScript file' };
          }
          return null;
        },
      });

      const decorations = extensionHost.getFileDecorations({
        name: 'index.ts',
        path: '/src/index.ts',
        is_dir: false,
      });
      expect(decorations.length).toBeGreaterThanOrEqual(1);
      const tsDecoration = decorations.find((d) => d.badge === 'TS');
      expect(tsDecoration).toBeDefined();
      expect(tsDecoration!.badgeColor).toBe('#3178c6');

      const noDecorations = extensionHost.getFileDecorations({
        name: 'readme.md',
        path: '/readme.md',
        is_dir: false,
      });
      const tsOnly = noDecorations.filter((d) => d.badge === 'TS');
      expect(tsOnly.length).toBe(0);
    });
  });
});
