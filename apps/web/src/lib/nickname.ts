const STORAGE_KEY = "smotrim-nickname";

/**
 * Remember the visitor's nickname for the lifetime of the browser tab.
 * Using sessionStorage (not localStorage) so two people on the same machine
 * (different tabs) can have different nicknames, while reloads and silent
 * re-joins keep the same identity instead of falling back to «Гость».
 */
export function getNickname(): string {
  try {
    return sessionStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setNickname(name: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Storage may be unavailable (private mode); the nickname just won't persist.
  }
}