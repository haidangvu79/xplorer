import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import KeyboardShortcutsSettings from '@/components/KeyboardShortcutsSettings';
import KeyboardShortcutsDialog from '@/components/dialogs/KeyboardShortcutsDialog';
import { saveAdvancedFeatures } from '@/lib/ui-state';

const { getShortcuts } = vi.hoisted(() => {
  const binding = (action: string, keys: string) => ({
    id: action,
    keys: [keys],
    action,
    context: null,
    enabled: true,
    profile: 'default',
    description: `${action} description`,
    global: false,
    key_combination: keys,
  });
  return {
    getShortcuts: vi.fn(() =>
      Promise.resolve([
        binding('Copy', 'ctrl+c'),
        binding('OpenTerminal', 'ctrl+`'),
        binding('NaturalLanguageSearch', 'ctrl+shift+f'),
      ]),
    ),
  };
});

vi.mock('@/lib/tauri-api', () => ({ TauriAPI: { getShortcuts } }));

const lists = [
  ['Settings', () => <KeyboardShortcutsSettings />],
  ['the shortcuts dialog', () => <KeyboardShortcutsDialog isOpen onClose={vi.fn()} />],
] as const;

describe('shortcuts of advanced features', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it.each(lists)('are listed in %s only while advanced features are on', async (_name, list) => {
    render(list());
    expect(await screen.findByText(/^Copy/)).toBeInTheDocument();
    expect(screen.queryByText(/^(OpenTerminal|Open Terminal)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^(NaturalLanguageSearch|AI Search)/)).not.toBeInTheDocument();

    act(() => saveAdvancedFeatures(true));
    expect(screen.getAllByText(/^(OpenTerminal|Open Terminal)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^(NaturalLanguageSearch|AI Search)/).length).toBeGreaterThan(0);
  });
});
