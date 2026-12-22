import { TauriAPI } from '@/lib/tauri-api';

export interface ReferenceResult {
  /** Path relative to the searched folder */
  file: string;
  line: number;
  text: string;
}

const CODE_EXTENSIONS = ['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java'];
const MAX_IDENTIFIERS = 5;
const MAX_FILES_PER_IDENTIFIER = 20;
const MAX_TEXT_LENGTH = 120;

/** Code files below `folder` that mention one of the identifiers. */
export const searchReferences = async (
  identifiers: string[],
  folder: string,
): Promise<ReferenceResult[]> => {
  const results: ReferenceResult[] = [];
  for (const id of identifiers.slice(0, MAX_IDENTIFIERS)) {
    const matches = await TauriAPI.grepSearch(id, folder, MAX_FILES_PER_IDENTIFIER, {
      caseSensitive: true,
      extensions: CODE_EXTENSIONS,
    });
    for (const m of matches) {
      const file = m.file.startsWith(folder) ? m.file.slice(folder.length + 1) : m.file;
      // One line may mention several identifiers
      if (results.some((r) => r.file === file && r.line === m.line)) continue;
      results.push({ file, line: m.line, text: m.content.trim().slice(0, MAX_TEXT_LENGTH) });
    }
  }
  return results;
};
