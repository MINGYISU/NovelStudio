/** The keys that add a section from the focused row (TREE-12), as this computer writes them. */
export function addKeys(where: 'after' | 'inside'): string {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  if (mac) return where === 'after' ? '⌘↵' : '⇧⌘↵';
  return where === 'after' ? 'Ctrl+Enter' : 'Ctrl+Shift+Enter';
}
