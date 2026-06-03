import './styles.css';
import { connection, ensureCloudPlannerToken, PlannerAuthRequiredError, settingsApi, workspaceApi } from './api';
import { renderConnectScreen, detectAuthCallback } from './components/connectScreen';
import { createQuickCapture } from './components/quickCapture';
import { mountUserMenu } from './components/userMenu';
import { showToast } from './components/toast';
import { itemStore } from './state/itemStore';
import { installDragAutoScroll } from './utils/dragAutoScroll';

// Heavy components are dynamically imported below so the initial bundle stays
// small. Each split chunk only loads when it's actually needed:
//   - Views: when their route is visited
//   - Search overlay / feedback modal / agents / focus mode / reminders /
//     migration banner: only after the shell paints (or on first interaction)

type ViewFn = (onChange: () => Promise<void>) => Promise<HTMLElement>;

export type Route =
  | 'today'
  | 'matrix'
  | 'inbox'
  | 'projects'
  | 'followups'
  | 'email'
  | 'calendar'
  | 'boards'
  | 'review'
  | 'wins'
  | 'upgrade'
  | 'triage'
  | 'settings';

const routes: Record<Route, () => Promise<ViewFn>> = {
  today: () => import('./views/today').then((m) => m.renderToday),
  matrix: () => import('./views/matrix').then((m) => m.renderMatrix),
  inbox: () => import('./views/inbox').then((m) => m.renderInbox),
  projects: () => import('./views/projects').then((m) => m.renderProjects),
  followups: () => import('./views/followups').then((m) => m.renderFollowups),
  email: () => import('./views/email').then((m) => m.renderEmail),
  calendar: () => import('./views/calendar').then((m) => m.renderCalendar),
  boards: () => import('./views/boards').then((m) => m.renderBoardsPicker),
  review: () => import('./views/review').then((m) => m.renderReview),
  wins: () => import('./views/wins').then((m) => m.renderWins),
  upgrade: () => import('./views/upgrade').then((m) => m.renderUpgrade),
  triage: () => import('./views/triage').then((m) => m.renderTriage),
  settings: () => import('./views/settings').then((m) => m.renderSettings),
};

const NAV_ORDER_STORAGE_KEY = 'planner.navOrder';

const NAV_ITEMS: { label: string; route: Route; hint: string }[] = [
  { label: 'Today', route: 'today', hint: "What you're working on right now" },
  { label: 'Matrix', route: 'matrix', hint: 'Urgent \u00d7 Important \u2014 decide what actually matters' },
  { label: 'Raw List', route: 'inbox', hint: 'Stuff you dumped in, not sorted yet' },
  { label: 'Projects', route: 'projects', hint: 'Bigger things with multiple steps' },
  { label: 'Waiting', route: 'followups', hint: 'Anything you\u2019re waiting on a person for' },
  { label: 'Emails', route: 'email', hint: 'Turn Gmail threads into reminders' },
  { label: 'Calendar', route: 'calendar', hint: 'Your Google Calendar \u2014 see, edit, and turn meetings into tasks' },
  { label: 'Boards', route: 'boards', hint: 'Trello-style kanban boards for visual planning' },
  { label: 'This Week', route: 'review', hint: "A recap of the week + plan the next" },
  { label: 'Wins', route: 'wins', hint: 'Points and finished tasks \u2014 week, month, year, all time' },
  { label: 'Cleanup', route: 'triage', hint: 'Old items \u2014 decide one by one' },
  { label: 'Settings', route: 'settings', hint: 'Theme, timing, Gmail, backup' },
];

const app = document.querySelector<HTMLDivElement>('#app')!;
let shellMounted = false;
let viewMount: HTMLElement | null = null;
let captureMount: HTMLElement | null = null;

function currentRoute(): Route {
  // Hash may carry a query suffix (e.g. "#calendar?gconnected=1" after the
  // OAuth round-trip). Drop everything from "?" before looking up the route.
  const raw = window.location.hash.replace('#', '') || 'today';
  const bare = raw.split('?')[0].split('/')[0] as Route;
  return bare in routes ? bare : 'today';
}

function currentBoardId(): string | null {
  const raw = window.location.hash.replace('#', '');
  const [bare] = raw.split('?');
  const parts = bare.split('/');
  if (parts[0] !== 'boards') return null;
  return parts[1] || null;
}

// Detect the post-OAuth landing once per page load and pop a toast. The hash
// gets rewritten to drop "?gconnected=1" so subsequent refreshes don't re-fire.
let oauthToastShown = false;
function maybeAnnounceGoogleConnected() {
  if (oauthToastShown) return;
  const raw = window.location.hash.replace('#', '');
  const [bare, query] = raw.split('?');
  if (!query || !new URLSearchParams(query).has('gconnected')) return;
  oauthToastShown = true;
  // Strip the query so back/forward and view re-renders don't see it again.
  // Use replaceState so we don't trigger a hashchange event.
  history.replaceState(null, '', `#${bare || 'today'}`);
  void showToast({ message: 'Connected to Google. You\u2019re all set.' });
}

function renderShell() {
  // Paint the shell synchronously. Theme is already applied from
  // localStorage by the inline bootstrap script in index.html, so we don't
  // wait on /api/settings before painting. Settings + workspace data are
  // fetched in the background and the workspace switcher hydrates when the
  // data arrives. This shaves ~200ms-1s off the boot for cloud users.
  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" id="app-sidebar">
        <div class="sidebar-brand">
          <h1>Planner</h1>
          <span class="muted">Your to-do dashboard</span>
        </div>
        <div class="workspace-switcher" id="workspace-switcher">
          <button type="button" class="workspace-trigger" disabled aria-busy="true">
            <span class="workspace-label muted small">Planner</span>
            <span class="workspace-name muted">Loading…</span>
          </button>
        </div>
        <nav class="sidebar-nav" id="app-nav" aria-label="Main sections"></nav>
        <div class="sidebar-footer">
          <div id="agents-chip-host"></div>
          <a id="nav-upgrade" class="sidebar-action sidebar-action--upgrade" href="#upgrade" title="Planner Pro billing through Stripe">
            <span>Upgrade</span>
            <span class="sidebar-action-badge">Pro</span>
          </a>
          <button id="open-search" class="sidebar-action" aria-label="Search everything (press /)" title="Search everything (press /)">
            <span>Search</span>
            <kbd>/</kbd>
          </button>
          <button id="open-feedback" class="sidebar-action" aria-label="Send feedback" title="Send feedback">
            <span>Feedback</span>
          </button>
          <button id="open-help" class="sidebar-action" aria-label="How this works (press ?)" title="How this works (press ?)">
            <span>How it works</span>
            <kbd>?</kbd>
          </button>
          <button id="toggle-theme" class="sidebar-action" aria-label="Toggle light / dark theme" title="Toggle light / dark theme">
            <span>Toggle theme</span>
          </button>
        </div>
      </aside>
      <div class="sidebar-backdrop" id="sidebar-backdrop" aria-hidden="true"></div>
      <main class="app-main">
        <div id="focus-mode-host"></div>
        <div id="user-menu-host" class="user-menu-host"></div>
        <button id="nav-toggle" class="nav-toggle" aria-label="Toggle navigation">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16"/>
          </svg>
          <span class="sr-only">Menu</span>
        </button>
        <div id="migration-banner-slot" class="migration-banner-slot"></div>
        <div id="view" class="view" tabindex="-1"></div>
        <div id="capture" class="capture"></div>
      </main>
    </div>
  `;
  renderNav();
  viewMount = app.querySelector<HTMLElement>('#view');
  captureMount = app.querySelector<HTMLElement>('#capture');
  captureMount!.appendChild(createQuickCapture(refreshView));

  const userMenuHost = app.querySelector<HTMLElement>('#user-menu-host');
  if (userMenuHost) {
    const userMenu = mountUserMenu({
      onSignOut: () => {
        showConnectScreen('manual');
      },
      onOpenSettings: () => {
        navigate('settings');
      },
      onOpenSupport: (identity) => {
        // The support drawer is a fairly chunky chunk (Anthropic streaming
        // plumbing + a few hundred lines of UI), so we lazy-load it like the
        // other modal-style components in the sidebar.
        void import('./components/supportPanel').then((m) => m.openSupportDrawer(identity));
      },
    });
    userMenuHost.innerHTML = '';
    userMenuHost.appendChild(userMenu.element);
  }

  shellMounted = true;

  // Wire up sidebar buttons synchronously (cheap event listeners only) but
  // defer loading the popups they open. Each handler imports its module on
  // first click — it stays out of the initial bundle until the user hits the
  // shortcut. The first click pays a one-time fetch (a few KB, gzipped).
  app.querySelector('#open-search')!.addEventListener('click', () => {
    void import('./components/searchOverlay').then((m) => m.openSearchOverlay(refreshView));
  });
  app.querySelector('#open-feedback')!.addEventListener('click', () => {
    void import('./components/feedbackModal').then((m) => m.openFeedbackModal());
  });
  app.querySelector('#open-help')!.addEventListener('click', () => openShortcutHelp());
  app.querySelector('#toggle-theme')!.addEventListener('click', async () => {
    const current = (document.body.dataset.theme as 'dark' | 'light') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    document.body.dataset.theme = next;
    try {
      localStorage.setItem('plannerTheme', next);
    } catch {
      /* ignore */
    }
    await settingsApi.update({ theme: next });
  });
  app.querySelector('#nav-toggle')!.addEventListener('click', () => {
    document.body.classList.toggle('nav-open');
  });
  app.querySelector('#sidebar-backdrop')!.addEventListener('click', () => {
    document.body.classList.remove('nav-open');
  });

  // Hydrate everything that doesn't need to block first paint. We schedule
  // it after the browser has had a chance to paint the shell + view.
  scheduleIdle(() => {
    // Workspace switcher: shell already shows a "Loading..." placeholder.
    void renderWorkspaceSwitcher();
    // Settings: only used to keep the theme in sync if the user changed it
    // on another device. Fire-and-forget; theme cache is the source of
    // truth for the initial paint.
    void settingsApi.get().then(
      (settings) => {
        if (document.body.dataset.theme !== settings.theme) {
          document.body.dataset.theme = settings.theme;
        }
        try {
          localStorage.setItem('plannerTheme', settings.theme);
        } catch {
          /* private mode, ignore */
        }
      },
      () => {
        /* ignore — initial paint is already done */
      },
    );
    // Agents status chip, focus mode, calendar reminder scheduler — all
    // load lazily so the shell paint isn't blocked on parsing them.
    void import('./components/agentsPanel').then(({ mountAgentsStatusChip, openAgentsModal }) => {
      const chipHost = app.querySelector<HTMLElement>('#agents-chip-host');
      if (!chipHost) return;
      const chip = mountAgentsStatusChip({ onOpen: () => void openAgentsModal() });
      chipHost.innerHTML = '';
      chipHost.appendChild(chip.element);
    });
    void import('./components/focusMode').then(({ mountFocusMode }) => {
      const focusHost = app.querySelector<HTMLElement>('#focus-mode-host');
      if (!focusHost) return;
      const focusMode = mountFocusMode();
      focusHost.innerHTML = '';
      focusHost.appendChild(focusMode.element);
    });
    void import('./reminders').then(({ initReminders }) => initReminders());
  });
}

// requestIdleCallback isn't on every browser (Safari lags) — fall back to a
// short setTimeout so deferred work still runs.
function scheduleIdle(fn: () => void): void {
  type IdleWindow = Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  const w = window as IdleWindow;
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(fn, { timeout: 1000 });
  } else {
    setTimeout(fn, 0);
  }
}

function loadNavOrder(): Route[] {
  try {
    const raw = localStorage.getItem(NAV_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const known = new Set(NAV_ITEMS.map((i) => i.route));
    const seen = new Set<Route>();
    const order: Route[] = [];
    for (const value of parsed) {
      if (typeof value === 'string' && known.has(value as Route) && !seen.has(value as Route)) {
        seen.add(value as Route);
        order.push(value as Route);
      }
    }
    return order;
  } catch {
    return [];
  }
}

function saveNavOrder(order: Route[]): void {
  try {
    localStorage.setItem(NAV_ORDER_STORAGE_KEY, JSON.stringify(order));
  } catch {
    // localStorage can throw in private modes; ignore — order will reset next load.
  }
}

// NAV_ITEMS in source order is the default. Saved order is honored first; any
// new routes added later (after a release) get appended at the end so they
// stay reachable.
function orderedNavItems(): typeof NAV_ITEMS {
  const saved = loadNavOrder();
  if (saved.length === 0) return NAV_ITEMS.slice();
  const byRoute = new Map(NAV_ITEMS.map((item) => [item.route, item] as const));
  const result: typeof NAV_ITEMS = [];
  const used = new Set<Route>();
  for (const route of saved) {
    const item = byRoute.get(route);
    if (item) {
      result.push(item);
      used.add(route);
    }
  }
  for (const item of NAV_ITEMS) {
    if (!used.has(item.route)) result.push(item);
  }
  return result;
}

function renderNav() {
  const nav = app.querySelector<HTMLElement>('#app-nav');
  if (!nav) return;
  const active = currentRoute();
  const items = orderedNavItems();
  nav.innerHTML = items
    .map((item) => {
      const isActive = item.route === active;
      return `<a class="nav-link${isActive ? ' is-active' : ''}" href="#${item.route}" data-route="${item.route}" draggable="true" title="${item.hint}">${item.label}</a>`;
    })
    .join('');
  wireNavDragAndDrop(nav);

  // Footer Upgrade link sits outside the draggable nav but still needs the
  // active-state highlight when route === 'upgrade'.
  const upgradeLink = app.querySelector<HTMLElement>('#nav-upgrade');
  if (upgradeLink) {
    upgradeLink.classList.toggle('is-active', active === 'upgrade');
  }
}

function wireNavDragAndDrop(nav: HTMLElement) {
  let draggingRoute: Route | null = null;

  const clearDropMarkers = () => {
    nav
      .querySelectorAll<HTMLElement>('.nav-link.is-drop-before, .nav-link.is-drop-after')
      .forEach((el) => el.classList.remove('is-drop-before', 'is-drop-after'));
  };

  const linkAt = (event: DragEvent): HTMLAnchorElement | null => {
    const target = event.target as HTMLElement | null;
    return target?.closest<HTMLAnchorElement>('.nav-link') ?? null;
  };

  nav.addEventListener('dragstart', (event) => {
    const link = linkAt(event);
    if (!link) return;
    draggingRoute = (link.dataset.route as Route) ?? null;
    link.classList.add('is-dragging');
    nav.classList.add('is-reordering');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      // Some browsers refuse to start a drag without payload data.
      event.dataTransfer.setData('text/plain', draggingRoute ?? '');
    }
  });

  nav.addEventListener('dragend', () => {
    draggingRoute = null;
    nav.classList.remove('is-reordering');
    nav.querySelectorAll<HTMLElement>('.nav-link.is-dragging').forEach((el) =>
      el.classList.remove('is-dragging'),
    );
    clearDropMarkers();
  });

  nav.addEventListener('dragover', (event) => {
    if (!draggingRoute) return;
    const link = linkAt(event);
    if (!link) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    clearDropMarkers();
    if (link.dataset.route === draggingRoute) return;
    const rect = link.getBoundingClientRect();
    const before = event.clientY < rect.top + rect.height / 2;
    link.classList.add(before ? 'is-drop-before' : 'is-drop-after');
  });

  nav.addEventListener('dragleave', (event) => {
    // Only clear when leaving the nav entirely; intra-link transitions are
    // handled by the next dragover firing on the new target.
    if (event.target === nav) clearDropMarkers();
  });

  nav.addEventListener('drop', (event) => {
    if (!draggingRoute) return;
    const link = linkAt(event);
    if (!link) return;
    event.preventDefault();
    const targetRoute = link.dataset.route as Route | undefined;
    clearDropMarkers();
    if (!targetRoute || targetRoute === draggingRoute) return;
    const rect = link.getBoundingClientRect();
    const before = event.clientY < rect.top + rect.height / 2;
    const order = orderedNavItems().map((item) => item.route);
    const fromIdx = order.indexOf(draggingRoute);
    if (fromIdx === -1) return;
    order.splice(fromIdx, 1);
    let toIdx = order.indexOf(targetRoute);
    if (toIdx === -1) return;
    if (!before) toIdx += 1;
    order.splice(toIdx, 0, draggingRoute);
    saveNavOrder(order);
    renderNav();
  });
}

export async function renderWorkspaceSwitcher() {
  const host = app.querySelector<HTMLElement>('#workspace-switcher');
  if (!host) return;
  // One request fetches both list + activeId — used to be two parallel
  // calls that hit /api/workspaces twice (each round-tripping to Supabase
  // for both the workspaces table and the settings table).
  const { workspaces, active } = await workspaceApi.listWithActive();
  const menuId = 'workspace-menu';
  host.innerHTML = `
    <button
      type="button"
      class="workspace-trigger"
      id="workspace-trigger"
      aria-haspopup="menu"
      aria-expanded="false"
      aria-controls="${menuId}"
      title="Switch planner"
    >
      <span class="workspace-label muted small">Planner</span>
      <span class="workspace-name">${escapeHtml(active?.name ?? 'My planner')}</span>
      <span class="workspace-caret" aria-hidden="true">\u25be</span>
    </button>
    <div class="workspace-menu" id="${menuId}" role="menu" hidden>
      <div class="workspace-menu-list" role="none">
        ${workspaces
          .map(
            (ws) => `
          <button
            type="button"
            class="workspace-option${ws.id === active?.id ? ' is-active' : ''}"
            role="menuitemradio"
            aria-checked="${ws.id === active?.id ? 'true' : 'false'}"
            data-workspace-id="${ws.id}"
          >
            <span class="workspace-option-name">${escapeHtml(ws.name)}</span>
            ${ws.id === active?.id ? '<span class="workspace-option-check" aria-hidden="true">\u2713</span>' : ''}
          </button>
        `,
          )
          .join('')}
      </div>
      <div class="workspace-menu-footer">
        <button type="button" class="workspace-new" id="workspace-new">+ New planner</button>
        <a class="workspace-manage" href="#settings">Manage planners</a>
      </div>
    </div>
  `;

  const trigger = host.querySelector<HTMLButtonElement>('#workspace-trigger')!;
  const menu = host.querySelector<HTMLElement>(`#${menuId}`)!;

  const closeMenu = () => {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
  const openMenu = () => {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    setTimeout(() => {
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onKeyDown, true);
    }, 0);
  };
  const onDocClick = (event: MouseEvent) => {
    if (!host.contains(event.target as Node)) closeMenu();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      closeMenu();
      trigger.focus();
    }
  };

  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.hidden) openMenu();
    else closeMenu();
  });

  host.querySelectorAll<HTMLButtonElement>('[data-workspace-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.workspaceId!;
      closeMenu();
      if (id === active?.id) return;
      await workspaceApi.setActive(id);
      // Items are workspace-scoped; the cached items in the store belong
      // to the old workspace. Blow them away so the next view render
      // re-fetches against the new workspace.
      itemStore.reset();
      await renderWorkspaceSwitcher();
      await refreshView();
      // Reminder scheduler is workspace-scoped — restart it so we pick up the
      // new workspace's calendar instead of firing for the previous one.
      void import('./reminders').then(({ initReminders }) => initReminders());
    });
  });

  host.querySelector<HTMLButtonElement>('#workspace-new')!.addEventListener('click', async () => {
    const name = window.prompt('Name your new planner (e.g. Work, Personal, School):');
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const ws = await workspaceApi.create(trimmed);
    await workspaceApi.setActive(ws.id);
    itemStore.reset();
    closeMenu();
    await renderWorkspaceSwitcher();
    await refreshView();
    void import('./reminders').then(({ initReminders }) => initReminders());
  });
}

function showConnectScreen(reason: 'first-run' | 'token-rejected' | 'manual'): void {
  shellMounted = false;
  viewMount = null;
  captureMount = null;
  // Items belong to whoever was signed in. Drop them so we don't briefly
  // render someone else's data after the next sign-in.
  itemStore.reset();
  app.innerHTML = '';
  app.appendChild(
    renderConnectScreen({
      reason,
      onConnected: async () => {
        await refreshView();
      },
    }),
  );
}

export function openConnectScreen(): void {
  showConnectScreen('manual');
}

// renderShell() is now synchronous (paints the shell template + mounts the
// quickCapture before any awaits) so two concurrent refreshView() runs can't
// double-mount it the way they used to. Kept as a function so the call sites
// stay clear about *why* they need the shell.
function ensureShell(): void {
  if (shellMounted) return;
  renderShell();
}

// Coalesce overlapping refreshView() calls. The latest call wins; any
// in-flight call resolves and the next requested route runs once.
let viewInFlight = false;
let viewQueued = false;

async function refreshView(): Promise<void> {
  // Supabase emails (password recovery, signup confirm, magic link) bring the
  // user back with #access_token=...&type=recovery in the URL hash. The
  // supabase-js client auto-creates a session from that hash; we still need
  // to surface a UI for the recovery case so the user can pick a new password.
  const callback = detectAuthCallback();
  if (callback.type === 'recovery') {
    shellMounted = false;
    viewMount = null;
    captureMount = null;
    app.innerHTML = '';
    app.appendChild(
      renderConnectScreen({
        reason: 'password-recovery',
        onConnected: async () => {
          await refreshView();
        },
      }),
    );
    return;
  }
  if (!connection.isConfigured()) {
    if (connection.getBackendMode() === 'cloud') {
      showConnectScreen('first-run');
      return;
    }
    // Same-machine browsers get the token handed to them by the server's
    // loopback /api/bootstrap route, so the user never has to see a "paste a
    // token" screen for a normal local install. If it fails (remote install,
    // server offline, tunneled host), fall back to the manual connect screen.
    app.innerHTML = '<div class="bootstrap-splash muted">Connecting to your planner\u2026</div>';
    const ok = await connection.bootstrap();
    if (!ok) {
      showConnectScreen('first-run');
      return;
    }
  }
  // Cloud users need a planner-server bearer token for Calendar/Gmail/MCP
  // even though their tasks load via Supabase directly. Mint one transparently
  // on first need so they never have to touch Settings \u2192 Create MCP key.
  if (connection.getBackendMode() === 'cloud') {
    void ensureCloudPlannerToken();
  }
  // Coalesce overlapping refreshView() calls. If one is already running,
  // mark another pending; the active call re-runs once after it finishes,
  // honoring whatever the latest hash is. Without this guard, two concurrent
  // refreshView() runs (initial boot + post-OAuth hashchange) both saw
  // shellMounted=false and both appended a quickCapture into #capture --
  // producing two stacked input bars at the bottom.
  if (viewInFlight) {
    viewQueued = true;
    return;
  }
  viewInFlight = true;
  try {
    if (!shellMounted) ensureShell();
    renderNav();
    maybeAnnounceGoogleConnected();
    const route = currentRoute();
    const container = viewMount!;
    // Show a subtle loading state immediately so tab switches feel snappy
    // even while data + the view's chunk are in flight.
    container.classList.add('view-is-loading');
    const boardId = route === 'boards' ? currentBoardId() : null;
    const view = boardId
      ? await import('./views/boards').then((m) => m.renderBoard(boardId, refreshView))
      : await routes[route]().then((fn) => fn(refreshView));
    container.innerHTML = '';
    container.appendChild(view);
    container.classList.remove('view-is-loading');
    document.body.classList.remove('nav-open');
    try {
      sessionStorage.removeItem(STALE_CHUNK_RELOAD_KEY);
    } catch {
      /* ignore */
    }
    // Fire-and-forget: check once per session whether there's legacy
    // IndexedDB data to recover, and drop a banner above the current view if
    // there is. Deliberately not awaited so it never delays the first paint.
    void maybeShowMigrationBanner();
  } catch (err) {
    if (err instanceof PlannerAuthRequiredError) {
      showConnectScreen('token-rejected');
      return;
    }
    if (isChunkLoadError(err) && tryRecoverFromStaleChunks()) {
      return;
    }
    const isCloud = connection.getBackendMode() === 'cloud';
    const isLocalDev = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
    const errorMessage = (err as Error).message ?? 'Unknown error';
    const heading = isCloud ? "Couldn't load your planner." : "Couldn't reach the planner server.";
    const help = isCloud
      ? 'This usually means your sign-in session is stale. Sign out and back in to fix it.'
      : isLocalDev
        ? 'Is the server running? Check the terminal where you ran <code>npm run dev</code>.'
        : 'The deployed planner server may be unreachable. Try again in a moment, or contact whoever runs this instance.';
    const errorHtml = `
        <div class="view-error">
          <h2>${heading}</h2>
          <p class="muted">${escapeHtml(errorMessage)}</p>
          <p class="muted">${help}</p>
          <button type="button" class="primary" id="retry-connect">Retry</button>
          ${
            isCloud
              ? '<button type="button" class="ghost" id="sign-out-reset">Sign out</button>'
              : '<button type="button" class="ghost" id="change-server">Change server / token</button>'
          }
        </div>
      `;
    const wireErrorActions = (host: HTMLElement) => {
      host.querySelector('#retry-connect')?.addEventListener('click', () => void refreshView());
      host.querySelector('#change-server')?.addEventListener('click', () => showConnectScreen('manual'));
      host.querySelector('#sign-out-reset')?.addEventListener('click', async () => {
        try {
          await connection.signOut();
        } catch {
          // ignore — we're going to wipe local state anyway
        }
        // Belt-and-suspenders: clear any leftover Supabase session keys so
        // the next reload definitely lands on the sign-in screen.
        try {
          for (const k of Object.keys(localStorage)) {
            if (k.startsWith('sb-')) localStorage.removeItem(k);
          }
          for (const k of Object.keys(sessionStorage)) {
            if (k.startsWith('sb-')) sessionStorage.removeItem(k);
          }
        } catch {
          /* private mode etc. */
        }
        showConnectScreen('manual');
      });
    };
    if (viewMount) {
      viewMount.classList.remove('view-is-loading');
      viewMount.innerHTML = errorHtml;
      wireErrorActions(viewMount);
    } else {
      shellMounted = false;
      viewMount = null;
      captureMount = null;
      app.innerHTML = `<div class="bootstrap-splash text-ink">${errorHtml}</div>`;
      wireErrorActions(app);
    }
  } finally {
    viewInFlight = false;
    if (viewQueued) {
      viewQueued = false;
      void refreshView();
    }
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Vite emits content-hashed filenames for code-split chunks (e.g.
// `inbox-CbWk1U7E.js`). When a new build is deployed, old tabs still hold the
// previous index.html and ask for chunks that no longer exist on the CDN — the
// dynamic import rejects with "Failed to fetch dynamically imported module".
// The fix is a one-shot hard reload so the tab pulls the new index.html with
// new chunk names. We gate on sessionStorage so a genuinely-broken deploy
// doesn't spin in a reload loop.
function isChunkLoadError(err: unknown): boolean {
  const msg = (err as Error)?.message ?? '';
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg)
  );
}

const STALE_CHUNK_RELOAD_KEY = 'planner:stale-chunk-reload';

function tryRecoverFromStaleChunks(): boolean {
  try {
    if (sessionStorage.getItem(STALE_CHUNK_RELOAD_KEY) === '1') return false;
    sessionStorage.setItem(STALE_CHUNK_RELOAD_KEY, '1');
  } catch {
    // sessionStorage unavailable (private mode, etc.) — fall through to reload
    // anyway; a single retry still beats showing a misleading error.
  }
  window.location.reload();
  return true;
}

// We only ever want to run the migration check once per page load — the scan
// enumerates every IndexedDB at the origin, which is cheap but not free, and
// the result doesn't change mid-session.
let migrationChecked = false;

async function maybeShowMigrationBanner(): Promise<void> {
  if (migrationChecked) return;
  migrationChecked = true;
  const slot = document.querySelector<HTMLElement>('#migration-banner-slot');
  if (!slot) return;
  const { checkForMigration, renderMigrationBanner } = await import(
    './components/migrationBanner'
  );
  const check = await checkForMigration();
  if (!check.show) return;
  if (slot.querySelector('.migration-banner')) return;
  slot.appendChild(
    renderMigrationBanner({
      scan: check.scan,
      onImported: () => refreshView(),
      onDismissed: () => {
        /* nothing more to do — banner removed itself */
      },
    }),
  );
}

function navigate(route: Route) {
  window.location.hash = route;
}

window.addEventListener('hashchange', () => void refreshView());

document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement | null;
  const typing =
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

  if (!typing && event.key === '/') {
    event.preventDefault();
    void import('./components/searchOverlay').then((m) => m.openSearchOverlay(refreshView));
    return;
  }
  if (!typing && event.key === '?') {
    event.preventDefault();
    openShortcutHelp();
    return;
  }
  if (typing) return;

  const cards = [...document.querySelectorAll<HTMLElement>('.item-card')];
  const focused = document.activeElement as HTMLElement | null;
  const index = cards.findIndex((card) => card === focused);
  if (event.key === 'j' && cards.length) {
    const next = cards[index + 1] ?? cards[0];
    next.focus();
  }
  if (event.key === 'k' && cards.length) {
    const prev = cards[index - 1] ?? cards[cards.length - 1];
    prev.focus();
  }
  if (event.key === 'e' && focused?.classList.contains('item-card')) {
    focused.querySelector<HTMLElement>('[data-action="edit"]')?.click();
  }
  if (event.key === 's' && focused?.classList.contains('item-card')) {
    focused.querySelector<HTMLElement>('[data-action="snooze"]')?.click();
  }
  if (event.key === 'd' && focused?.classList.contains('item-card')) {
    focused.querySelector<HTMLElement>('[data-action="done"]')?.click();
  }
  if (event.key.toLowerCase() === 'p' && focused?.classList.contains('item-card')) {
    focused.querySelector<HTMLElement>('[data-action="toggle-pin"]')?.click();
  }
});

function openShortcutHelp() {
  if (document.querySelector('#shortcut-help')) return;
  const overlay = document.createElement('div');
  overlay.id = 'shortcut-help';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="shortcut-help-title">
      <header class="modal-header">
        <h2 id="shortcut-help-title">How this works</h2>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body stack gap">
        <section class="help-section">
          <h3>The 30-second version</h3>
          <ol class="help-steps">
            <li><strong>Dump anything</strong> into the box at the bottom (<strong>Quick add</strong>). Don\u2019t overthink it.</li>
            <li>Open <strong>Raw List</strong> later and decide what each thing actually is: a quick task, a project, or something you're waiting on a person for.</li>
            <li>Each morning, open <strong>Today</strong> and pin up to <strong>3</strong> things you actually want to finish. That's your day.</li>
            <li>Once a week, open <strong>This Week</strong> to see what you finished and plan the next week.</li>
          </ol>
        </section>
        <section class="help-section">
          <h3>What each section is for</h3>
          <dl class="help-list">
            <dt>Today</dt><dd>Your 3 pinned priorities, plus anything past due, ignored too long, or waiting too long.</dd>
            <dt>Matrix</dt><dd>The 7 Habits 2\u00d72 \u2014 sort what you\u2019re juggling by <em>urgent</em> vs <em>important</em>. Drag items around. Aim to live in Q2 (Not Urgent + Important).</dd>
            <dt>Raw List</dt><dd>Stuff you dumped in but haven't sorted. File each one as a Task, Project, or Follow-up.</dd>
            <dt>Projects</dt><dd>Bigger efforts with more than one step. Filter by tag or status.</dd>
            <dt>Waiting</dt><dd>Anything blocked on a person. Shows who you're chasing and who's chasing you.</dd>
            <dt>Emails</dt><dd>(Optional) Pull Gmail threads you care about and turn them into follow-ups.</dd>
            <dt>This Week</dt><dd>Recap of wins, what's still open, and a "Plan next week" button.</dd>
            <dt>Cleanup</dt><dd>Go through ignored items one-at-a-time. Keep, hide, shelve, or finish.</dd>
          </dl>
        </section>
        <section class="help-section">
          <h3>What the statuses mean</h3>
          <dl class="help-list">
            <dt><span class="status-dot dot-active"></span> In progress</dt><dd>You're actively working on this.</dd>
            <dt><span class="status-dot dot-waiting"></span> Waiting on someone</dt><dd>Ball's in their court. You're not supposed to do anything until they reply.</dd>
            <dt><span class="status-dot dot-snoozed"></span> Hidden until later</dt><dd>You don't want to see it until a specific date.</dd>
            <dt><span class="status-dot dot-parked"></span> On hold</dt><dd>Not dead, but not now. Revisit in Cleanup later.</dd>
            <dt><span class="status-dot dot-done"></span> Done</dt><dd>Finished. Counted in your weekly recap.</dd>
          </dl>
        </section>
        <section class="help-section">
          <h3>Quick-add shortcuts (<strong>Quick add</strong> bar)</h3>
          <dl class="help-list">
            <dt><code>#school</code></dt><dd>Adds a tag. Use tags to filter later.</dd>
            <dt><code>@sarah</code></dt><dd>Adds a person. Good for follow-ups.</dd>
            <dt><code>tomorrow</code> / <code>next friday</code> / <code>in 3 days</code></dt><dd>Sets the due date automatically.</dd>
          </dl>
          <p class="muted small">Example: <code>Finish lab report #school @prof.lee by friday</code></p>
        </section>
        <section class="help-section">
          <h3>Keyboard shortcuts</h3>
          <dl class="shortcut-list">
            <dt><kbd>/</kbd></dt><dd>Search everything</dd>
            <dt><kbd>?</kbd></dt><dd>Open this guide</dd>
            <dt><kbd>j</kbd> / <kbd>k</kbd></dt><dd>Next / previous item in the list</dd>
            <dt><kbd>e</kbd></dt><dd>Edit the highlighted item</dd>
            <dt><kbd>s</kbd></dt><dd>Hide (snooze) the highlighted item</dd>
            <dt><kbd>d</kbd></dt><dd>Mark the highlighted item done</dd>
            <dt><kbd>p</kbd></dt><dd>Pin the highlighted item to Today (max 3)</dd>
            <dt><kbd>Esc</kbd></dt><dd>Close any popup</dd>
          </dl>
        </section>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', esc);
  };
  const esc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', esc);
  overlay.querySelector('.modal-close')!.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
}

installDragAutoScroll();
if (matchMedia('(hover: none)').matches) document.body.classList.add('is-touch');
void refreshView();
