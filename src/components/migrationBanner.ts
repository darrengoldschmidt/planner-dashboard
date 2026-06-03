import { importSnapshot } from '../api';
import { itemStore } from '../state/itemStore';
import { scanIndexedDbForPlannerData, type MigrationScanResult } from '../utils/migrateFromIdb';
import { openConfirm } from './confirm';
import { showToast } from './toast';

// Three levels of "don't bother me":
// - SESSION_KEY: hidden for this browser tab only (sessionStorage). Reappears
//   next time the app boots so a user who clicked "Not now" isn't stuck
//   without a visible recovery path.
// - FOREVER_KEY: user explicitly chose "Don't show again". We respect that
//   until they click it again in Settings.
// - COMPLETED_KEY: migration ran successfully at least once. Set automatically
//   so the banner doesn't flap back on after a successful import.
const SESSION_KEY = 'plannerMigrationDismissedSession';
const FOREVER_KEY = 'plannerMigrationDismissedForever';
const COMPLETED_KEY = 'plannerMigrationCompleted';

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function safeLocal(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export const migrationBanner = {
  isPermanentlyDismissed(): boolean {
    return safeLocal()?.getItem(FOREVER_KEY) === '1';
  },
  isSessionDismissed(): boolean {
    return safeSession()?.getItem(SESSION_KEY) === '1';
  },
  isMigrationCompleted(): boolean {
    return safeLocal()?.getItem(COMPLETED_KEY) === '1';
  },
  markCompleted(): void {
    safeLocal()?.setItem(COMPLETED_KEY, '1');
    safeSession()?.removeItem(SESSION_KEY);
  },
  dismissSession(): void {
    safeSession()?.setItem(SESSION_KEY, '1');
  },
  dismissForever(): void {
    safeLocal()?.setItem(FOREVER_KEY, '1');
    safeSession()?.setItem(SESSION_KEY, '1');
  },
  clearDismissals(): void {
    safeLocal()?.removeItem(FOREVER_KEY);
    safeSession()?.removeItem(SESSION_KEY);
  },
};

export type MigrationCheckResult =
  | { show: false }
  | { show: true; scan: MigrationScanResult };

// Runs on every app boot. Bails out cheaply when there's nothing to do so we
// don't pay for an IndexedDB enumeration on every refresh.
export async function checkForMigration(): Promise<MigrationCheckResult> {
  if (migrationBanner.isMigrationCompleted()) return { show: false };
  if (migrationBanner.isPermanentlyDismissed()) return { show: false };
  if (migrationBanner.isSessionDismissed()) return { show: false };
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
    return { show: false };
  }

  // Only nag users whose server is essentially fresh. If they already have
  // more than a handful of items, importing their ancient IndexedDB is likely
  // noise — they can still find the button in Settings if they want it.
  try {
    const items = await itemStore.list();
    if (items.length > 2) {
      migrationBanner.markCompleted();
      return { show: false };
    }
  } catch {
    return { show: false };
  }

  let scan: MigrationScanResult;
  try {
    scan = await scanIndexedDbForPlannerData();
  } catch {
    return { show: false };
  }

  if (scan.items.length === 0 && scan.workspaces.length === 0 && scan.emails.length === 0) {
    return { show: false };
  }
  return { show: true, scan };
}

export type MigrationBannerDeps = {
  scan: MigrationScanResult;
  onImported: () => Promise<void>;
  onDismissed: () => void;
};

// Renders the recovery banner. Sticky, full-width, lives above the current
// view so it's visible no matter which route the user is on.
export function renderMigrationBanner(deps: MigrationBannerDeps): HTMLElement {
  const { scan, onImported, onDismissed } = deps;
  const el = document.createElement('div');
  el.className = 'migration-banner';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Recover data from older version');

  const itemLabel = `${scan.items.length} ${scan.items.length === 1 ? 'item' : 'items'}`;
  const extras: string[] = [];
  if (scan.workspaces.length) {
    extras.push(`${scan.workspaces.length} planner${scan.workspaces.length === 1 ? '' : 's'}`);
  }
  if (scan.emails.length) {
    extras.push(`${scan.emails.length} email${scan.emails.length === 1 ? '' : 's'}`);
  }
  const extrasText = extras.length ? ` (plus ${extras.join(' and ')})` : '';

  el.innerHTML = `
    <div class="migration-banner-inner">
      <div class="migration-banner-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-7l-2-2H5a2 2 0 0 0-2 2Z"/>
          <path d="M12 11v6"/>
          <path d="m9 14 3 3 3-3"/>
        </svg>
      </div>
      <div class="migration-banner-body">
        <p class="migration-banner-title">
          Looks like ${itemLabel}${extrasText} from the previous version of this app are still saved in this browser.
        </p>
        <p class="migration-banner-sub muted small">
          We can bring them into your planner now. Nothing currently in your planner will be deleted.
        </p>
      </div>
      <div class="migration-banner-actions">
        <button type="button" class="primary" data-action="import">Import them now</button>
        <button type="button" data-action="later">Not now</button>
        <button type="button" class="ghost small" data-action="never">Don't show again</button>
      </div>
    </div>
  `;

  el.querySelector<HTMLButtonElement>('[data-action="import"]')!.addEventListener('click', async () => {
    const btn = el.querySelector<HTMLButtonElement>('[data-action="import"]')!;
    btn.disabled = true;
    btn.textContent = 'Importing…';
    try {
      const result = await importSnapshot({
        items: scan.items,
        workspaces: scan.workspaces,
        emails: scan.emails,
        // Intentionally NOT passing settings — we don't want to overwrite
        // the user's current theme / timing / active workspace with values
        // from an ancient snapshot.
        mode: 'merge',
      });
      // Items landed on the server without going through the store, so
      // the cache is now wrong. Drop it; the next read refetches.
      itemStore.reset();
      migrationBanner.markCompleted();
      el.remove();
      await showToast({
        message: `Imported ${result.items} item${result.items === 1 ? '' : 's'} from the old version.`,
      });
      await onImported();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Import them now';
      await showToast({
        message: `Import failed: ${(err as Error).message ?? 'unknown error'}`,
      });
    }
  });

  el.querySelector<HTMLButtonElement>('[data-action="later"]')!.addEventListener('click', () => {
    migrationBanner.dismissSession();
    el.remove();
    onDismissed();
  });

  el.querySelector<HTMLButtonElement>('[data-action="never"]')!.addEventListener('click', async () => {
    const confirmed = await openConfirm({
      title: "Don't offer this again?",
      message:
        "We won't ask about importing from the old browser version again. You can still find the importer in Settings → \u201cImport from old browser version\u201d.",
      confirmLabel: "Don't show again",
    });
    if (!confirmed) return;
    migrationBanner.dismissForever();
    el.remove();
    onDismissed();
  });

  return el;
}
