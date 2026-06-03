import { connection } from '../api';
import { showToast } from './toast';

export type UserMenuHandle = {
  element: HTMLElement;
  refresh: () => Promise<void>;
};

export function mountUserMenu(opts: {
  onSignOut: () => void;
  onOpenSettings: () => void;
  onOpenSupport: (identity: { email?: string; name?: string }) => void;
}): UserMenuHandle {
  const root = document.createElement('div');
  root.className = 'user-menu';

  const refresh = async () => {
    const isCloud = connection.getBackendMode() === 'cloud';
    let email: string | null = null;
    let displayName: string | null = null;
    if (isCloud) {
      try {
        const user = await connection.getCloudUser();
        email = user?.email ?? null;
        const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
        const metaName = typeof meta.full_name === 'string' ? meta.full_name
          : typeof meta.name === 'string' ? meta.name
          : null;
        displayName = metaName;
      } catch {
        // Keep nulls; we'll fall back to a generic label below.
      }
    }

    const initials = computeInitials(displayName ?? email ?? (isCloud ? '?' : 'LP'));
    const actionLabel = isCloud ? 'Sign out' : 'Disconnect';
    const actionAttr = isCloud ? 'sign-out' : 'disconnect';

    // If there's no separate display name, show the email as the single
    // identity line. Showing it twice (title + subtitle) just looked like a
    // bug.
    const primaryLine = displayName ?? email ?? (isCloud ? 'Your account' : 'Local planner');
    const secondaryLine = displayName && email ? email : null;

    root.innerHTML = `
      <button
        type="button"
        class="user-menu-trigger"
        id="user-menu-trigger"
        aria-haspopup="menu"
        aria-expanded="false"
        aria-label="Account"
        title="Account"
      >
        <span class="user-menu-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
      </button>
      <div class="user-menu-popover" role="menu" hidden>
        <div class="user-menu-section-label">ACCOUNT</div>
        <div class="user-menu-identity">
          <span class="user-menu-avatar user-menu-avatar-lg" aria-hidden="true">${escapeHtml(initials)}</span>
          <div class="user-menu-identity-text">
            <span class="user-menu-name">${escapeHtml(primaryLine)}</span>
            ${secondaryLine ? `<span class="user-menu-email">${escapeHtml(secondaryLine)}</span>` : ''}
          </div>
        </div>
        <div class="user-menu-divider" role="separator"></div>
        <button type="button" class="user-menu-item" data-action="open-support">Get help</button>
        <button type="button" class="user-menu-item" data-action="open-settings">Account settings</button>
        <button type="button" class="user-menu-item user-menu-item-danger" data-action="${actionAttr}">${actionLabel}</button>
      </div>
    `;

    const trigger = root.querySelector<HTMLButtonElement>('.user-menu-trigger')!;
    const popover = root.querySelector<HTMLElement>('.user-menu-popover')!;

    const onDocClick = (event: MouseEvent) => {
      if (!root.contains(event.target as Node)) closeMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu();
        trigger.focus();
      }
    };
    const closeMenu = () => {
      popover.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
    const openMenu = () => {
      popover.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      // Defer registration so the click that opened the menu doesn't
      // immediately close it via the document-level listener.
      setTimeout(() => {
        document.addEventListener('click', onDocClick, true);
        document.addEventListener('keydown', onKeyDown, true);
      }, 0);
    };

    trigger.addEventListener('click', (event) => {
      event.stopPropagation();
      if (popover.hidden) openMenu();
      else closeMenu();
    });

    root.querySelector<HTMLButtonElement>('[data-action="open-support"]')!.addEventListener('click', () => {
      closeMenu();
      // Pass the freshest identity we have to the drawer so Pace can greet
      // the user by name and so escalation emails carry a reply-to address.
      opts.onOpenSupport({
        email: email ?? undefined,
        name: displayName ?? undefined,
      });
    });

    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')!.addEventListener('click', () => {
      closeMenu();
      opts.onOpenSettings();
    });

    root.querySelector<HTMLButtonElement>('[data-action="sign-out"]')?.addEventListener('click', async () => {
      closeMenu();
      try {
        await connection.signOut();
      } catch (err) {
        await showToast({ message: (err as Error).message || "Couldn't sign out." });
        return;
      }
      await showToast({ message: 'Signed out.' });
      opts.onSignOut();
    });

    root.querySelector<HTMLButtonElement>('[data-action="disconnect"]')?.addEventListener('click', async () => {
      closeMenu();
      connection.setToken('');
      await showToast({ message: 'Disconnected from the local server.' });
      opts.onSignOut();
    });
  };

  void refresh();

  return { element: root, refresh };
}

function computeInitials(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return '?';
  const local = trimmed.includes('@') ? trimmed.split('@')[0] : trimmed;
  const parts = local.split(/[.\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
