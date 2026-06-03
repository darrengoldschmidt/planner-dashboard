import {
  connection,
  exportSnapshot,
  importSnapshot,
  settingsApi,
  workspaceApi,
} from '../api';
import { renderAgentsPanel } from '../components/agentsPanel';
import { openConfirm } from '../components/confirm';
import { migrationBanner } from '../components/migrationBanner';
import { mountReminderPicker } from '../components/reminderPicker';
import { showToast } from '../components/toast';
import { itemStore } from '../state/itemStore';
import {
  disconnectGoogle,
  getCachedGoogleStatus,
  refreshGoogleStatus,
  startGoogleConnect,
} from '../google';
import {
  ensureNotificationPermission,
  fireTestNotification,
  refreshReminders,
} from '../reminders';
import { scanIndexedDbForPlannerData } from '../utils/migrateFromIdb';
import { uiPrefs } from '../utils/prefs';
import { openConnectScreen, renderWorkspaceSwitcher } from '../main';

export async function renderSettings(onChange: () => Promise<void>) {
  const [settings, workspaces, activeWorkspace] = await Promise.all([
    settingsApi.get(),
    workspaceApi.list(),
    workspaceApi.getActive(),
  ]);
  // Prime the Google status cache for the active workspace so the Connect /
  // Connected-as block renders synchronously below.
  if (activeWorkspace) await refreshGoogleStatus(activeWorkspace.id);
  const googleStatus = activeWorkspace
    ? getCachedGoogleStatus(activeWorkspace.id)
    : null;
  const root = document.createElement('section');
  root.className = 'stack gap view-settings';
  root.innerHTML = `
    <header class="view-header settings-header">
      <div class="stack gap-xs">
        <h1>Settings</h1>
        <p class="muted">Change how things look, how strict the reminders are, hook up Gmail, and back up your data. <span class="muted small">Changes save automatically.</span></p>
      </div>
      <span class="save-status" id="save-status" aria-live="polite" data-state="idle"></span>
    </header>
    <section class="card stack gap">
      <div class="stack gap-sm">
        <h2 class="card-title">Storage mode</h2>
        <p class="muted small">Keep using the local SQLite server while testing cloud accounts. Switching modes reloads the app shell; it does not delete data from either place.</p>
      </div>
      <label class="field">
        <span>Backend</span>
        <select id="backend-mode">
          <option value="local" ${connection.getBackendMode() === 'local' ? 'selected' : ''}>Local server (current SQLite planner)</option>
          <option value="cloud" ${connection.getBackendMode() === 'cloud' ? 'selected' : ''}>Cloud account (Supabase)</option>
        </select>
      </label>
      <div class="row gap-sm wrap">
        <button type="button" id="open-connect-settings">Configure ${connection.getBackendMode() === 'cloud' ? 'cloud login' : 'server token'}</button>
        ${connection.getBackendMode() === 'cloud' ? '<button type="button" class="ghost" id="cloud-sign-out">Sign out of cloud</button>' : ''}
      </div>
    </section>
    <section class="card stack gap" id="planners-card">
      <div class="stack gap-sm">
        <h2 class="card-title">Planners</h2>
        <p class="muted small">Keep separate lists for different areas of your life (work, personal, school\u2026). Each planner has its own items, projects, and follow-ups. Theme and timing settings are shared.</p>
      </div>
      <ul class="planner-list" id="planner-list">
        ${workspaces
          .map(
            (ws) => `
          <li class="planner-row${ws.id === activeWorkspace?.id ? ' is-active' : ''}" data-workspace-id="${ws.id}">
            <div class="planner-row-main">
              <span class="planner-name">${escape(ws.name)}</span>
              ${ws.id === activeWorkspace?.id ? '<span class="planner-badge">Current</span>' : ''}
            </div>
            <div class="planner-row-actions">
              ${ws.id === activeWorkspace?.id ? '' : '<button type="button" data-action="switch">Switch to</button>'}
              <button type="button" data-action="rename">Rename</button>
              <button type="button" data-action="delete" class="danger"${workspaces.length <= 1 ? ' disabled title="You need to keep at least one planner"' : ''}>Delete</button>
            </div>
          </li>
        `,
          )
          .join('')}
      </ul>
      <div class="row gap-sm">
        <button type="button" class="primary" id="planner-create">+ New planner</button>
      </div>
    </section>
    <form class="card stack gap" id="settings-form">
      <fieldset class="stack gap settings-fieldset">
        <legend>Reminders &amp; timing</legend>
        <div class="grid two">
          <label class="field">
            <span>"Haven't touched in a while" \u2014 how many days?</span>
            <input type="number" name="staleDays" min="1" value="${settings.staleDays}" />
            <span class="muted small">If you don\u2019t open or edit an active item in this many days, it shows up in the "Haven\u2019t touched" group on Today. Lower = nags you sooner.</span>
          </label>
          <label class="field">
            <span>"Waiting too long" \u2014 how many days?</span>
            <input type="number" name="waitingQuietDays" min="1" value="${settings.waitingQuietDays}" />
            <span class="muted small">If someone you\u2019re waiting on doesn\u2019t respond in this many days, the item surfaces so you can nudge them.</span>
          </label>
          <label class="field">
            <span>Which day is your weekly review?</span>
            <input type="number" name="reviewDay" min="0" max="6" value="${settings.reviewDay}" />
            <span class="muted small">0 = Sunday, 1 = Monday, \u2026, 6 = Saturday. Used to decide when "this week" starts.</span>
          </label>
          <label class="field">
            <span>Appearance</span>
            <select name="theme">
              <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Dark (easier at night)</option>
              <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Light (easier in daylight)</option>
            </select>
          </label>
        </div>
        <div class="settings-toggle">
          <label>
            <input type="checkbox" name="promptScoresOnCreate" ${uiPrefs.getPromptScoresOnCreate() ? 'checked' : ''} />
            <span>Ask for importance &amp; difficulty when I add a task</span>
          </label>
          <span class="muted small">When on, a popup opens right after you add something so you can rate it 1\u201310. Off by default \u2014 you can always rate from the item\u2019s edit screen.</span>
        </div>
      </fieldset>
      <fieldset class="stack gap settings-fieldset" id="reminders-fieldset">
        <legend>Calendar reminders</legend>
        <p class="muted small">Get a popup + sound on whatever screen you’re using when an event on your Google Calendar is about to start. Works as long as this planner tab is open in any browser window.</p>
        <div class="reminder-permission" id="reminder-permission-row" hidden>
          <p class="warn small" id="reminder-permission-msg"></p>
          <button type="button" class="primary" id="reminder-permission-btn">Allow notifications</button>
        </div>
        <div class="stack gap-sm">
          <span class="field-label">Default reminders for every event</span>
          <p class="muted small">Add as many as you like — e.g. one 30 min before and one 5 min before. You can also set per-event reminders from the calendar.</p>
          <div id="reminder-defaults-picker"></div>
        </div>
        <div class="row gap-sm wrap">
          <button type="button" id="reminder-test-btn">Test reminder (popup + sound)</button>
        </div>
      </fieldset>
      <fieldset class="stack gap settings-fieldset">
        <legend>Google connection for <em>${escape(activeWorkspace?.name ?? 'this planner')}</em> (optional)</legend>
        <p class="muted small">Connect a Google account so the <strong>Emails</strong> and <strong>Calendar</strong> pages can read your Gmail and your calendar. One click \u2014 you\u2019ll be sent to Google to confirm, then back here. Each planner can use a different account (work in one, personal in another). Skip this if you don\u2019t want to use those pages.</p>
        <div class="google-connect-row" id="google-connect-row">
          ${renderGoogleConnectRow(googleStatus)}
        </div>
        <label class="field">
          <span>Gmail label to watch</span>
          <input name="gmailTrackingLabel" value="${escape(activeWorkspace?.gmailTrackingLabel ?? 'STARRED')}" />
          <span class="muted small">Any email with this label shows up on the Emails page for this planner. <code>STARRED</code> works without any setup \u2014 just star emails in Gmail.</span>
        </label>
      </fieldset>
      <fieldset class="stack gap settings-fieldset" id="agent-access-fieldset">
        <legend>Planner server &amp; agent access</legend>
        <p class="muted small">Point any MCP-capable agent (Claude Code, Cursor, Claude Desktop, Windsurf) at your planner. The panel below shows the URL, the ${connection.getBackendMode() === 'cloud' ? 'per-agent keys you mint here' : 'bearer token your local server printed on first boot'}, and a copy-pasteable config snippet for each agent.</p>
        <div id="agents-panel-mount"></div>
      </fieldset>
      <fieldset class="stack gap settings-fieldset" id="coach-fieldset">
        <legend>Break-it-down coach</legend>
        <p class="muted small">A friendly chat agent inside the "Break it down" modal that helps you turn a vague task into one or two concrete next moves. Open any task and click <strong>Chat with coach</strong>. By default the planner server&rsquo;s key powers it; paste your own Anthropic key here to use your own account instead.</p>
        <label class="field">
          <span>Your Anthropic API key (optional)</span>
          <input
            type="password"
            id="coach-api-key"
            autocomplete="off"
            spellcheck="false"
            placeholder="sk-ant-…"
            value="${escape(connection.getCoachApiKey())}"
          />
          <span class="muted small">Stored only in this browser. Sent to the planner server with each coach request and never written to disk. Get a key at <a href="https://console.anthropic.com/" target="_blank" rel="noopener noreferrer">console.anthropic.com</a>.</span>
        </label>
        <div class="row gap-sm wrap">
          <button type="button" class="ghost" id="coach-api-key-clear">Forget this key</button>
        </div>
      </fieldset>
      <fieldset class="stack gap settings-fieldset">
        <legend>Backup &amp; restore</legend>
        <p class="muted small">Data lives in <code>server/data/planner.db</code>. For extra safety, download a JSON snapshot. Restoring replaces everything on the server.</p>
        <div class="row gap-sm wrap">
          <button type="button" class="primary" id="export-json" title="Download a JSON file with all your items and settings">Download backup (.json)</button>
          <label class="button-like" title="Restore from a backup file \u2014 this replaces everything currently saved">Restore from backup\u2026<input id="import-json" type="file" accept="application/json" hidden /></label>
          ${
            connection.getBackendMode() === 'cloud'
              ? '<label class="button-like" title="Merge a local JSON backup into this cloud account without deleting existing cloud data">Import backup to cloud\\u2026<input id="import-cloud-json" type="file" accept="application/json" hidden /></label>'
              : ''
          }
        </div>
        <details class="migrate-idb">
          <summary>Import from old browser version</summary>
          <p class="muted small">The previous version of this app saved tasks directly in your browser (IndexedDB). If you used it before the server + MCP setup, those tasks are still here \u2014 scan for them and pull them into your planner without overwriting anything you\u2019ve added since.</p>
          <div class="row gap-sm wrap">
            <button type="button" id="migrate-scan">Scan browser storage\u2026</button>
            <button type="button" class="ghost small" id="migrate-reenable"${migrationBanner.isPermanentlyDismissed() ? '' : ' hidden'}>Re-enable the \u201cimport\u201d banner</button>
          </div>
          <div id="migrate-report" class="migrate-report" hidden></div>
        </details>
      </fieldset>
    </form>
  `;
  const form = root.querySelector<HTMLFormElement>('#settings-form')!;
  // Stop browsers from submitting on enter-in-a-field — every field auto-saves
  // on its own, so a submit would be redundant and kick the user to the top.
  form.addEventListener('submit', (event) => event.preventDefault());

  root.querySelector<HTMLSelectElement>('#backend-mode')?.addEventListener('change', async (event) => {
    const mode = (event.target as HTMLSelectElement).value === 'cloud' ? 'cloud' : 'local';
    connection.setBackendMode(mode);
    await showToast({ message: mode === 'cloud' ? 'Cloud mode selected. Sign in to continue.' : 'Local server mode selected.' });
    openConnectScreen();
  });
  root.querySelector<HTMLButtonElement>('#open-connect-settings')?.addEventListener('click', () => {
    openConnectScreen();
  });
  root.querySelector<HTMLButtonElement>('#cloud-sign-out')?.addEventListener('click', async () => {
    await connection.signOut();
    await showToast({ message: 'Signed out of cloud planner.' });
    openConnectScreen();
  });

  const statusEl = root.querySelector<HTMLElement>('#save-status')!;
  let savedHideTimer: number | undefined;
  // In-flight saves stack up if the user bangs on a slider — we don't want
  // "Saved" flashing before the next save completes. A simple counter is
  // enough because every started save increments and every finished one
  // decrements; we only show "Saved" when the counter is back to zero.
  let pendingSaves = 0;
  const setStatus = (state: 'saving' | 'saved' | 'error', message?: string) => {
    if (savedHideTimer) {
      window.clearTimeout(savedHideTimer);
      savedHideTimer = undefined;
    }
    statusEl.dataset.state = state;
    if (state === 'saving') statusEl.textContent = 'Saving\u2026';
    else if (state === 'saved') statusEl.textContent = '\u2713 Saved';
    else statusEl.textContent = message ?? 'Couldn\u2019t save';
    if (state === 'saved') {
      savedHideTimer = window.setTimeout(() => {
        if (statusEl.dataset.state === 'saved' && pendingSaves === 0) {
          statusEl.dataset.state = 'idle';
          statusEl.textContent = '';
        }
      }, 1500);
    }
  };
  // NOTE: we intentionally do NOT call the parent `onChange()` after each
  // auto-save. `onChange` re-renders the settings view, which would yank
  // focus out of whatever field the user is still typing in. Other views
  // read settings on their own next render, and theme is applied directly
  // to <body> below, so live refresh isn't needed here.
  const runSave = async (fn: () => Promise<void>) => {
    pendingSaves += 1;
    setStatus('saving');
    try {
      await fn();
      pendingSaves -= 1;
      if (pendingSaves === 0) setStatus('saved');
    } catch (err) {
      pendingSaves = Math.max(0, pendingSaves - 1);
      setStatus('error', (err as Error).message || 'Couldn\u2019t save');
    }
  };

  // Debounced flush for fields where the user is typing (numbers, text). The
  // blur/change handler force-flushes so leaving the field never leaves you
  // wondering if the last keystroke landed.
  const makeDebounced = <T>(
    delayMs: number,
    runner: (value: T) => Promise<void>,
  ) => {
    let timer: number | undefined;
    let latest: T;
    const flush = async () => {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      await runSave(() => runner(latest));
    };
    const schedule = (value: T) => {
      latest = value;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        void runSave(() => runner(latest));
      }, delayMs);
    };
    return { schedule, flush };
  };

  // Track the last successfully-saved values so we can skip no-op writes
  // (e.g. tabbing through a number input without changing it).
  const baseline = {
    staleDays: settings.staleDays,
    waitingQuietDays: settings.waitingQuietDays,
    reviewDay: settings.reviewDay,
    theme: settings.theme,
    gmailTrackingLabel: activeWorkspace?.gmailTrackingLabel ?? 'STARRED',
  };

  const clampInt = (raw: string, min: number, max: number, fallback: number) => {
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  const saveNumber = async (
    field: 'staleDays' | 'waitingQuietDays' | 'reviewDay',
    value: number,
  ) => {
    if (baseline[field] === value) return;
    await settingsApi.update({ [field]: value });
    baseline[field] = value;
  };
  const staleDbc = makeDebounced<number>(500, (v) => saveNumber('staleDays', v));
  const waitingDbc = makeDebounced<number>(500, (v) => saveNumber('waitingQuietDays', v));
  const reviewDbc = makeDebounced<number>(500, (v) => saveNumber('reviewDay', v));

  const wireNumberInput = (
    input: HTMLInputElement,
    min: number,
    max: number,
    field: 'staleDays' | 'waitingQuietDays' | 'reviewDay',
    dbc: ReturnType<typeof makeDebounced<number>>,
  ) => {
    input.addEventListener('input', () => {
      const v = clampInt(input.value, min, max, baseline[field]);
      dbc.schedule(v);
    });
    input.addEventListener('change', () => {
      const v = clampInt(input.value, min, max, baseline[field]);
      // Reflect the clamped value back so the user sees what was saved.
      if (String(v) !== input.value) input.value = String(v);
      void dbc.flush();
    });
  };
  wireNumberInput(form.staleDays as HTMLInputElement, 1, 9999, 'staleDays', staleDbc);
  wireNumberInput(
    form.waitingQuietDays as HTMLInputElement,
    1,
    9999,
    'waitingQuietDays',
    waitingDbc,
  );
  wireNumberInput(form.reviewDay as HTMLInputElement, 0, 6, 'reviewDay', reviewDbc);

  (form.theme as HTMLSelectElement).addEventListener('change', () => {
    const next = (form.theme as HTMLSelectElement).value as 'dark' | 'light';
    if (baseline.theme === next) return;
    document.body.dataset.theme = next;
    void runSave(async () => {
      await settingsApi.update({ theme: next });
      baseline.theme = next;
    });
  });

  (form.promptScoresOnCreate as HTMLInputElement).addEventListener('change', () => {
    const enabled = (form.promptScoresOnCreate as HTMLInputElement).checked;
    // Writes to localStorage synchronously; still wrap so the user gets a
    // "Saved" flash for consistency with the server-side fields.
    void runSave(async () => {
      uiPrefs.setPromptScoresOnCreate(enabled);
    });
  });

  if (activeWorkspace) {
    const labelDbc = makeDebounced<string>(500, async (raw) => {
      const value = raw.trim() || 'STARRED';
      if (baseline.gmailTrackingLabel === value) return;
      await workspaceApi.update(activeWorkspace.id, { gmailTrackingLabel: value });
      baseline.gmailTrackingLabel = value;
      await renderWorkspaceSwitcher();
    });
    const labelInput = form.gmailTrackingLabel as HTMLInputElement;
    labelInput.addEventListener('input', () => labelDbc.schedule(labelInput.value));
    labelInput.addEventListener('change', () => {
      if (!labelInput.value.trim()) labelInput.value = 'STARRED';
      void labelDbc.flush();
    });
  }

  // ----- Calendar reminders -------------------------------------------------
  const remindersHost = root.querySelector<HTMLElement>('#reminder-defaults-picker');
  const permissionRow = root.querySelector<HTMLElement>('#reminder-permission-row');
  const permissionMsg = root.querySelector<HTMLElement>('#reminder-permission-msg');
  const permissionBtn = root.querySelector<HTMLButtonElement>('#reminder-permission-btn');
  const testBtn = root.querySelector<HTMLButtonElement>('#reminder-test-btn');

  const updatePermissionRow = () => {
    if (!permissionRow || !permissionMsg || !permissionBtn) return;
    if (typeof Notification === 'undefined') {
      permissionRow.hidden = false;
      permissionMsg.textContent = 'This browser doesn’t support notifications, so reminders will only play a sound.';
      permissionBtn.hidden = true;
      return;
    }
    if (Notification.permission === 'granted') {
      permissionRow.hidden = true;
      return;
    }
    permissionRow.hidden = false;
    permissionBtn.hidden = false;
    permissionMsg.textContent =
      Notification.permission === 'denied'
        ? 'Notifications are blocked for this site. Click the lock icon in the address bar to allow them.'
        : 'Allow browser notifications so reminders can pop up over other windows.';
  };
  updatePermissionRow();

  permissionBtn?.addEventListener('click', async () => {
    await ensureNotificationPermission();
    updatePermissionRow();
  });

  testBtn?.addEventListener('click', async () => {
    await fireTestNotification();
    updatePermissionRow();
  });

  if (remindersHost) {
    let remindersBaseline = (settings.defaultReminderOffsets ?? []).slice();
    const remindersDbc = makeDebounced<number[]>(400, async (offsets) => {
      const next = [...offsets].sort((a, b) => b - a);
      const same =
        next.length === remindersBaseline.length &&
        next.every((v, i) => v === remindersBaseline[i]);
      if (same) return;
      await settingsApi.update({ defaultReminderOffsets: next });
      remindersBaseline = next;
      // Reschedule so the new defaults take effect for already-loaded events.
      void refreshReminders();
    });
    mountReminderPicker(remindersHost, {
      initial: remindersBaseline,
      onChange: (offsets) => {
        remindersDbc.schedule(offsets);
      },
    });
  }
  // ---------------------------------------------------------------------------

  const agentsMount = root.querySelector<HTMLElement>('#agents-panel-mount');
  if (agentsMount) {
    agentsMount.appendChild(renderAgentsPanel({ variant: 'inline' }));
  }

  const googleRow = root.querySelector<HTMLElement>('#google-connect-row');
  const refreshGoogleRow = async () => {
    if (!activeWorkspace || !googleRow) return;
    await refreshGoogleStatus(activeWorkspace.id);
    googleRow.innerHTML = renderGoogleConnectRow(getCachedGoogleStatus(activeWorkspace.id));
    bindGoogleRow();
  };
  const bindGoogleRow = () => {
    if (!activeWorkspace || !googleRow) return;
    googleRow.querySelector<HTMLButtonElement>('#google-connect')?.addEventListener('click', () => {
      startGoogleConnect(activeWorkspace.id);
    });
    googleRow
      .querySelector<HTMLButtonElement>('#google-disconnect')
      ?.addEventListener('click', async () => {
        const confirmed = await openConfirm({
          title: 'Disconnect Google?',
          message:
            'The planner will forget the connection for this planner. The Emails and Calendar pages will stop working until you connect again.',
          confirmLabel: 'Disconnect',
        });
        if (!confirmed) return;
        await disconnectGoogle(activeWorkspace.id);
        await refreshGoogleRow();
        await showToast({ message: 'Disconnected from Google.' });
      });
  };
  bindGoogleRow();
  // ----- Break-it-down coach (Anthropic key override) -----------------------
  // Persist on every input so the user doesn't have to remember to "save" —
  // matches the rest of the settings page which auto-saves.
  const coachKeyInput = root.querySelector<HTMLInputElement>('#coach-api-key');
  if (coachKeyInput) {
    coachKeyInput.addEventListener('input', () => {
      connection.setCoachApiKey(coachKeyInput.value);
    });
  }
  root
    .querySelector<HTMLButtonElement>('#coach-api-key-clear')
    ?.addEventListener('click', async () => {
      connection.setCoachApiKey('');
      if (coachKeyInput) coachKeyInput.value = '';
      await showToast({ message: 'Forgot the saved coach key.' });
    });

  root.querySelector('#export-json')!.addEventListener('click', async () => {
    const snapshot = await exportSnapshot();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });
  root.querySelector<HTMLButtonElement>('#planner-create')!.addEventListener('click', async () => {
    const name = window.prompt('Name your new planner (e.g. Work, Personal, School):');
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const ws = await workspaceApi.create(trimmed);
    await workspaceApi.setActive(ws.id);
    itemStore.reset();
    await renderWorkspaceSwitcher();
    await showToast({ message: `Created planner "${ws.name}".` });
    await onChange();
  });

  root.querySelectorAll<HTMLElement>('.planner-row').forEach((row) => {
    const id = row.dataset.workspaceId!;
    row.querySelector<HTMLButtonElement>('[data-action="switch"]')?.addEventListener('click', async () => {
      await workspaceApi.setActive(id);
      itemStore.reset();
      await renderWorkspaceSwitcher();
      await onChange();
    });
    row.querySelector<HTMLButtonElement>('[data-action="rename"]')?.addEventListener('click', async () => {
      const current = workspaces.find((ws) => ws.id === id)?.name ?? '';
      const next = window.prompt('Rename this planner:', current);
      if (next === null) return;
      const trimmed = next.trim();
      if (!trimmed || trimmed === current) return;
      await workspaceApi.rename(id, trimmed);
      await renderWorkspaceSwitcher();
      await showToast({ message: `Renamed to "${trimmed}".` });
      await onChange();
    });
    row.querySelector<HTMLButtonElement>('[data-action="delete"]')?.addEventListener('click', async () => {
      if (workspaces.length <= 1) return;
      const target = workspaces.find((ws) => ws.id === id);
      if (!target) return;
      const confirmed = await openConfirm({
        title: `Delete "${target.name}"?`,
        message:
          'All items, projects, follow-ups, and synced emails inside this planner will be permanently removed. This cannot be undone.',
        confirmLabel: 'Delete planner',
      });
      if (!confirmed) return;
      await workspaceApi.remove(id);
      await renderWorkspaceSwitcher();
      await showToast({ message: `Deleted "${target.name}".` });
      await onChange();
    });
  });

  root.querySelector<HTMLButtonElement>('#migrate-scan')?.addEventListener('click', async () => {
    const report = root.querySelector<HTMLElement>('#migrate-report');
    if (!report) return;
    report.hidden = false;
    report.innerHTML = '<p class="muted small">Scanning browser databases\u2026</p>';
    try {
      const scan = await scanIndexedDbForPlannerData();
      const hasAnything =
        scan.items.length > 0 || scan.workspaces.length > 0 || scan.emails.length > 0 || scan.settings;
      if (!hasAnything) {
        report.innerHTML = `
          <p class="muted small">
            Didn\u2019t find any planner data in this browser\u2019s IndexedDB.
            ${
              scan.databasesScanned.length
                ? `Scanned: <code>${scan.databasesScanned.map(escape).join('</code>, <code>')}</code>.`
                : 'No IndexedDB databases exist for <code>localhost:5173</code> in this browser profile.'
            }
            ${
              Object.keys(scan.otherStoreCounts).length
                ? `<br/>Other stores found but unrecognised: <code>${Object.entries(scan.otherStoreCounts)
                    .map(([k, v]) => `${escape(k)} (${v})`)
                    .join('</code>, <code>')}</code>.`
                : ''
            }
          </p>
        `;
        return;
      }
      report.innerHTML = `
        <p class="muted small">Found in <code>${scan.databasesScanned.map(escape).join('</code>, <code>')}</code>:</p>
        <ul class="migrate-counts">
          <li><strong>${scan.items.length}</strong> item${scan.items.length === 1 ? '' : 's'}</li>
          <li><strong>${scan.workspaces.length}</strong> workspace${scan.workspaces.length === 1 ? '' : 's'}</li>
          <li><strong>${scan.emails.length}</strong> email thread${scan.emails.length === 1 ? '' : 's'}</li>
        </ul>
        <p class="muted small">Imports into your planner without deleting anything you\u2019ve already added. Old theme / timing settings are intentionally left behind so your current preferences stick.</p>
        <div class="row gap-sm wrap">
          <button type="button" class="primary" id="migrate-import">Import into planner</button>
        </div>
      `;
      report.querySelector<HTMLButtonElement>('#migrate-import')!.addEventListener('click', async () => {
        const confirmed = await openConfirm({
          title: 'Import old browser data?',
          message: `This will add ${scan.items.length} item(s), ${scan.workspaces.length} workspace(s), and ${scan.emails.length} email(s) from the old browser version. Items already on the server will be kept; any with a matching id will be updated to the imported version.`,
          confirmLabel: 'Import',
        });
        if (!confirmed) return;
        const result = await importSnapshot({
          items: scan.items,
          workspaces: scan.workspaces,
          emails: scan.emails,
          mode: 'merge',
        });
        // Import wrote items directly to the server, bypassing the store.
        // Drop the cache so the next read picks up the new rows.
        itemStore.reset();
        migrationBanner.markCompleted();
        await renderWorkspaceSwitcher();
        await showToast({
          message: `Imported ${result.items} item${result.items === 1 ? '' : 's'} from browser storage.`,
        });
        await onChange();
      });
    } catch (err) {
      report.innerHTML = `<p class="view-error-inline">Scan failed: ${escape((err as Error).message)}</p>`;
    }
  });

  root
    .querySelector<HTMLButtonElement>('#migrate-reenable')
    ?.addEventListener('click', async () => {
      migrationBanner.clearDismissals();
      await showToast({
        message:
          'Import banner re-enabled. If there\u2019s old data to recover, it\u2019ll show up next time you load the dashboard.',
      });
      await onChange();
    });

  root.querySelector<HTMLInputElement>('#import-json')!.addEventListener('change', async (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const confirmed = await openConfirm({
      title: 'Restore from backup?',
      message:
        'Restoring will replace everything you currently have \u2014 all planners, items, and synced emails. This cannot be undone.',
      confirmLabel: 'Restore',
    });
    if (!confirmed) {
      input.value = '';
      return;
    }
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    // Explicit mode so intent is obvious even if the payload JSON omits it.
    await importSnapshot({ ...parsed, mode: 'replace' });
    // Replace wiped the server's items; the store cache is now wrong.
    itemStore.reset();
    await renderWorkspaceSwitcher();
    await showToast({ message: 'Backup restored.' });
    await onChange();
  });

  root.querySelector<HTMLInputElement>('#import-cloud-json')?.addEventListener('change', async (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const confirmed = await openConfirm({
      title: 'Import backup to cloud?',
      message:
        'This will merge the backup into your signed-in cloud account. Existing cloud items are kept unless the backup contains the same IDs.',
      confirmLabel: 'Import to cloud',
    });
    if (!confirmed) {
      input.value = '';
      return;
    }
    const parsed = JSON.parse(await file.text());
    const result = await importSnapshot({ ...parsed, mode: 'merge' });
    itemStore.reset();
    await renderWorkspaceSwitcher();
    await showToast({
      message: `Imported ${result.items} item${result.items === 1 ? '' : 's'} to cloud.`,
    });
    await onChange();
  });
  return root;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderGoogleConnectRow(
  status: ReturnType<typeof getCachedGoogleStatus> | null,
): string {
  if (!status) {
    return '<p class="muted small">Pick a planner first.</p>';
  }
  if (!status.configured) {
    return `
      <p class="muted small">
        Google login isn\u2019t set up on this planner server yet. The person running the server needs to add a
        <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> to <code>server/.env</code>. See README.
      </p>
    `;
  }
  if (status.connected) {
    return `
      <div class="row gap-sm wrap between">
        <div class="stack gap-xs">
          <strong>Connected${status.email ? ` as ${escape(status.email)}` : ''}</strong>
          <span class="muted small">Gmail and Calendar are ready to use for this planner.</span>
        </div>
        <button type="button" id="google-disconnect" class="ghost">Disconnect</button>
      </div>
    `;
  }
  return `
    <div class="row gap-sm wrap between">
      <div class="stack gap-xs">
        <strong>Not connected yet</strong>
        <span class="muted small">One click \u2014 you\u2019ll be sent to Google to confirm, then back here.</span>
      </div>
      <button type="button" id="google-connect" class="primary">Connect Google</button>
    </div>
  `;
}
