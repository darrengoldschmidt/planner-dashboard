// UI-only preferences kept in localStorage.
//
// These are intentionally *not* part of the server-side `Settings` object so
// we don't have to touch the shared zod schema / SQL migration / backup format
// for every cosmetic toggle. If a preference ever needs to sync across
// devices, move it into `Settings` proper and mirror the cross-cutting edit
// checklist in AGENTS.md.

const PROMPT_SCORES_KEY = 'plannerPromptScoresOnCreate';
export const FOCUS_LIGHTNING_KEY = 'plannerFocusEdgeLightning';
export const FOCUS_ENTRY_ANIM_KEY = 'plannerFocusEntryAnimation';

export type FocusEntryAnimation = 'cinematic' | 'supernova' | 'off';

export const uiPrefs = {
  // When true, creating a new item pops up a modal asking for importance +
  // difficulty right after the item lands on the server. Off by default so
  // existing users don't suddenly get a dialog they didn't ask for.
  getPromptScoresOnCreate(): boolean {
    try {
      return localStorage.getItem(PROMPT_SCORES_KEY) === '1';
    } catch {
      return false;
    }
  },
  setPromptScoresOnCreate(enabled: boolean): void {
    try {
      if (enabled) localStorage.setItem(PROMPT_SCORES_KEY, '1');
      else localStorage.removeItem(PROMPT_SCORES_KEY);
    } catch {
      // ignore — private-mode browsers etc.
    }
  },
  // Edge lightning in Focus Mode. Default on; opt-out is local only.
  getFocusEdgeLightning(): boolean {
    try {
      const raw = localStorage.getItem(FOCUS_LIGHTNING_KEY);
      if (raw == null) return true;
      return raw === '1';
    } catch {
      return true;
    }
  },
  setFocusEdgeLightning(enabled: boolean): void {
    try {
      if (enabled) localStorage.setItem(FOCUS_LIGHTNING_KEY, '1');
      else localStorage.setItem(FOCUS_LIGHTNING_KEY, '0');
    } catch {
      // ignore
    }
  },
  // Entry animation that plays the moment a focus session begins. Default
  // 'cinematic' (the full flash + supernova + FOCUS title + shockwave combo).
  getFocusEntryAnimation(): FocusEntryAnimation {
    try {
      const raw = localStorage.getItem(FOCUS_ENTRY_ANIM_KEY);
      if (raw === 'supernova' || raw === 'off' || raw === 'cinematic') return raw;
      return 'cinematic';
    } catch {
      return 'cinematic';
    }
  },
  setFocusEntryAnimation(mode: FocusEntryAnimation): void {
    try {
      localStorage.setItem(FOCUS_ENTRY_ANIM_KEY, mode);
    } catch {
      // ignore
    }
  },
};
