import { useState, useEffect, useCallback } from 'react';
import { TauriAPI, ShortcutBinding } from '@/lib/tauri-api';
import {
  getKeyString,
  formatKeyComboForDisplay,
  getCategoryForAction,
  getLabelForAction,
  isAdvancedAction,
} from '@/lib/shortcut-utils';
import { useAdvancedFeatures } from '@/hooks/use-advanced-features';
import {
  Search,
  FileText,
  Navigation,
  CheckSquare,
  LayoutGrid,
  Settings2,
  Terminal,
  Puzzle,
  RotateCcw,
  X,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Keyboard,
} from 'lucide-react';

interface CategoryDef {
  label: string;
  icon: React.ElementType;
}

const CATEGORIES: Record<string, CategoryDef> = {
  'file-operations': { label: 'File Operations', icon: FileText },
  navigation: { label: 'Navigation', icon: Navigation },
  selection: { label: 'Selection', icon: CheckSquare },
  search: { label: 'Search & Filter', icon: Search },
  view: { label: 'View & Layout', icon: LayoutGrid },
  application: { label: 'Application', icon: Settings2 },
  terminal: { label: 'Terminal', icon: Terminal },
  extensions: { label: 'Extensions', icon: Puzzle },
};

const KeyboardShortcutsSettings = () => {
  const advanced = useAdvancedFeatures();
  const [shortcuts, setShortcuts] = useState<ShortcutBinding[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [capturedCombo, setCapturedCombo] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ShortcutBinding | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const loadShortcuts = useCallback(async () => {
    try {
      const data = await TauriAPI.getShortcuts();
      setShortcuts(data);
    } catch (err) {
      console.error('Failed to load shortcuts:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadShortcuts();
  }, [loadShortcuts]);

  // Key capture handler
  useEffect(() => {
    if (!editingId) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const combo = getKeyString(e);
      // Ignore bare modifier presses
      if (!combo || combo === 'ctrl' || combo === 'alt' || combo === 'shift' || combo === 'meta') {
        return;
      }

      // Escape cancels editing
      if (e.key === 'Escape') {
        setEditingId(null);
        setCapturedCombo(null);
        setConflict(null);
        return;
      }

      setCapturedCombo(combo);

      // Check for conflicts
      const existing = shortcuts.find(
        (s) =>
          s.id !== editingId &&
          (typeof s.key_combination === 'string' ? s.key_combination : '') === combo &&
          s.enabled,
      );
      setConflict(existing || null);
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [editingId, shortcuts]);

  const handleConfirmEdit = async () => {
    if (!editingId || !capturedCombo) return;

    const binding = shortcuts.find((s) => s.id === editingId);
    if (!binding) return;

    const updated: ShortcutBinding = {
      ...binding,
      key_combination: capturedCombo,
      keys: capturedCombo.split('+'),
    };

    try {
      await TauriAPI.updateShortcut(updated);
      await loadShortcuts();
      window.dispatchEvent(new CustomEvent('shortcuts-changed'));
    } catch (err) {
      console.error('Failed to update shortcut:', err);
    }

    setEditingId(null);
    setCapturedCombo(null);
    setConflict(null);
  };

  const handleResetSingle = async (id: string) => {
    try {
      await TauriAPI.resetSingleShortcut(id);
      await loadShortcuts();
      window.dispatchEvent(new CustomEvent('shortcuts-changed'));
    } catch (err) {
      console.error('Failed to reset shortcut:', err);
    }
  };

  const handleResetAll = async () => {
    try {
      await TauriAPI.resetShortcuts();
      await loadShortcuts();
      window.dispatchEvent(new CustomEvent('shortcuts-changed'));
    } catch (err) {
      console.error('Failed to reset shortcuts:', err);
    }
  };

  const toggleCategory = (cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  // Group shortcuts by category
  const getKeyComboString = (s: ShortcutBinding): string =>
    typeof s.key_combination === 'string' ? s.key_combination : '';

  const query = searchQuery.toLowerCase();
  const filtered = shortcuts.filter((s) => {
    if (!advanced && isAdvancedAction(s.action)) return false;
    if (!query) return true;
    const desc = (s.description || '').toLowerCase();
    const id = s.id.toLowerCase();
    const combo = getKeyComboString(s).toLowerCase();
    const label = getLabelForAction(s.action).toLowerCase();
    return (
      desc.includes(query) || id.includes(query) || combo.includes(query) || label.includes(query)
    );
  });

  const grouped = new Map<string, ShortcutBinding[]>();
  for (const s of filtered) {
    const cat = s.id.includes('.') ? 'extensions' : getCategoryForAction(s.action);
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat)!.push(s);
  }

  // Sort categories in defined order
  const categoryOrder = Object.keys(CATEGORIES);
  const sortedCategories = [...grouped.keys()].sort(
    (a, b) =>
      (categoryOrder.indexOf(a) === -1 ? 99 : categoryOrder.indexOf(a)) -
      (categoryOrder.indexOf(b) === -1 ? 99 : categoryOrder.indexOf(b)),
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="h-6 w-6 animate-spin rounded-full border-b-2 border-xp-text-secondary" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Search */}
      <div className="relative">
        <Search
          size={16}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-xp-text-secondary"
        />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search shortcuts..."
          className="h-9 w-full rounded-md border border-xp-border bg-xp-bg pl-9 pr-3 text-sm text-xp-text transition-colors placeholder:text-xp-text-muted focus:border-xp-focus focus:outline-none focus:ring-1 focus:ring-xp-focus"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-xp-text-secondary hover:text-xp-text"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* Shortcut count */}
      <div className="px-1 text-xs text-xp-text-secondary">
        {filtered.length} shortcut{filtered.length !== 1 ? 's' : ''}
        {searchQuery ? ` matching "${searchQuery}"` : ''}
      </div>

      {/* Category groups */}
      <div className="space-y-2">
        {sortedCategories.map((cat) => {
          const def = CATEGORIES[cat] || { label: cat, icon: Keyboard };
          const Icon = def.icon;
          const items = grouped.get(cat)!;
          const isCollapsed = collapsedCategories.has(cat);

          return (
            <div key={cat} className="overflow-hidden rounded-lg border border-xp-border/50">
              {/* Category header */}
              <button
                onClick={() => toggleCategory(cat)}
                className="flex w-full items-center gap-2 bg-xp-surface/50 px-4 py-2.5 text-left transition-colors hover:bg-xp-surface"
              >
                {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                <Icon size={15} className="text-xp-text-secondary" />
                <span className="text-sm font-medium text-xp-text">{def.label}</span>
                <span className="ml-auto text-xs text-xp-text-secondary">{items.length}</span>
              </button>

              {/* Shortcut rows */}
              {!isCollapsed && (
                <div className="divide-y divide-xp-border/30">
                  {items.map((shortcut) => {
                    const combo = getKeyComboString(shortcut);
                    const isEditing = editingId === shortcut.id;
                    const isExtension = shortcut.id.includes('.');
                    const extensionName = isExtension ? shortcut.id.split('.')[0] : null;

                    return (
                      <div
                        key={shortcut.id}
                        className={`flex items-center gap-3 px-4 py-2.5 transition-colors ${
                          isEditing ? 'bg-xp-selected' : 'hover:bg-xp-surface-light/50'
                        }`}
                      >
                        {/* Label + description */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm text-xp-text">
                              {shortcut.description || getLabelForAction(shortcut.action)}
                            </span>
                            {isExtension && (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded border border-xp-border bg-xp-surface-light px-1.5 py-0.5 text-[10px] font-medium text-xp-text-secondary">
                                <Puzzle size={10} />
                                {extensionName}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Key badge */}
                        <button
                          onClick={() => {
                            if (isEditing) {
                              setEditingId(null);
                              setCapturedCombo(null);
                              setConflict(null);
                            } else {
                              setEditingId(shortcut.id);
                              setCapturedCombo(null);
                              setConflict(null);
                            }
                          }}
                          title={isEditing ? 'Cancel editing' : 'Click to edit shortcut'}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus ${
                            isEditing
                              ? 'animate-pulse border-xp-focus bg-xp-selected text-xp-text'
                              : 'border-xp-border bg-xp-bg text-xp-text-secondary hover:border-xp-text-secondary hover:text-xp-text'
                          }`}
                        >
                          {(() => {
                            if (isEditing) {
                              return capturedCombo
                                ? formatKeyComboForDisplay(capturedCombo)
                                : 'Press keys...';
                            }
                            return formatKeyComboForDisplay(combo) || 'Unbound';
                          })()}
                        </button>

                        {/* Confirm / Reset */}
                        {isEditing && capturedCombo ? (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={handleConfirmEdit}
                              className="shrink-0 rounded bg-xp-fill px-2 py-1 text-xs font-medium text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
                            >
                              Save
                            </button>
                            <button
                              onClick={() => {
                                setEditingId(null);
                                setCapturedCombo(null);
                                setConflict(null);
                              }}
                              className="shrink-0 rounded px-2 py-1 text-xs text-xp-text-secondary transition-colors hover:bg-xp-surface-light hover:text-xp-text"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          !isEditing &&
                          !isExtension && (
                            <button
                              onClick={() => handleResetSingle(shortcut.id)}
                              title="Reset to default"
                              className="shrink-0 rounded p-1 text-xp-text-muted transition-colors hover:text-xp-text"
                            >
                              <RotateCcw size={13} />
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Conflict warning (shown when editing) */}
      {editingId && conflict && (
        <div className="flex items-center gap-2 rounded-md border border-xp-yellow/30 bg-xp-yellow/5 px-4 py-2.5 text-sm">
          <AlertTriangle size={16} className="shrink-0 text-xp-yellow" />
          <span className="text-xp-text">
            Conflicts with:{' '}
            <span className="font-medium">{conflict.description || conflict.id}</span>
          </span>
        </div>
      )}

      {/* Empty state */}
      {filtered.length === 0 && (
        <div className="py-8 text-center text-xp-text-secondary">
          {searchQuery ? `No shortcuts matching "${searchQuery}"` : 'No shortcuts configured'}
        </div>
      )}

      {/* Reset all */}
      <div className="pt-2">
        <button
          onClick={handleResetAll}
          className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-xp-text-secondary transition-colors hover:bg-xp-red/5 hover:text-xp-red"
        >
          <RotateCcw size={14} />
          Reset all shortcuts to defaults
        </button>
      </div>
    </div>
  );
};

export default KeyboardShortcutsSettings;
