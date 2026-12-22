import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchReferences } from '@/components/previews/code-references';

const api = vi.hoisted(() => ({ grepSearch: vi.fn() }));
vi.mock('@/lib/tauri-api', () => ({ TauriAPI: api }));

const match = (file: string, line: number, content: string) => ({
  file,
  line,
  content,
  filename: file.split('/').pop(),
});

describe('searchReferences', () => {
  beforeEach(() => {
    api.grepSearch.mockReset().mockResolvedValue([]);
  });

  it('looks for the exact names in code files and shows paths inside the folder', async () => {
    api.grepSearch.mockResolvedValueOnce([
      match('/work/R&D/src/a.ts', 3, `  new Parser(${'x'.repeat(200)})`),
    ]);
    const found = await searchReferences(['Parser'], '/work/R&D');
    expect(api.grepSearch).toHaveBeenCalledWith('Parser', '/work/R&D', 20, {
      caseSensitive: true,
      extensions: expect.arrayContaining(['ts', 'rs', 'py']),
    });
    expect(found).toEqual([
      { file: 'src/a.ts', line: 3, text: expect.stringMatching(/^new Parser\(x+$/) },
    ]);
    expect(found[0].text).toHaveLength(120);
  });

  it('lists a line once even if it mentions several names', async () => {
    api.grepSearch.mockResolvedValue([match('/w/a.ts', 1, 'parse(new Parser())')]);
    expect(await searchReferences(['parse', 'Parser'], '/w')).toHaveLength(1);
  });

  it('searches for the first five names only', async () => {
    await searchReferences(['a1', 'b1', 'c1', 'd1', 'e1', 'f1'], '/w');
    expect(api.grepSearch).toHaveBeenCalledTimes(5);
  });

  it('reports a failed search instead of an empty result', async () => {
    api.grepSearch.mockRejectedValue(new Error('no access'));
    await expect(searchReferences(['Parser'], '/w')).rejects.toThrow('no access');
  });
});
