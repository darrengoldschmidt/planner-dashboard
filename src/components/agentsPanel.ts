import {
  connection,
  mcpApi,
  mcpKeyApi,
  type McpActivityEntry,
  type McpKey,
  type McpToolInfo,
} from '../api';
import { openConfirm } from './confirm';
import { showToast } from './toast';
import { openConnectScreen } from '../main';

// -----------------------------------------------------------------------------
// Agents panel
//
// Per-assistant wizard for "connect Claude Code / Cursor / Claude Desktop to
// your planner". Each tab is self-contained: Create key → Download config →
// Restart. The technical noise (URL, tool list, activity log, tips) lives
// behind a "Technical details" disclosure at the bottom so non-devs never
// have to look at it.
//
// Used by both local-server users (single bearer token, no key creation step)
// and cloud (Supabase) users (per-assistant keys, mint-on-demand). Mode is
// detected from connection.getBackendMode().
// -----------------------------------------------------------------------------

export type AgentsPanelVariant = 'modal' | 'inline';

type Mode = 'local' | 'cloud';

// Auto-minted internal browser key (see ensureCloudPlannerToken in api.ts).
// Hidden from the assistant list because it isn't an assistant the user
// manages — revoking it would break their own browser's Calendar/Gmail.
const INTERNAL_BROWSER_KEY_NAME = 'Web app';

// -----------------------------------------------------------------------------
// Per-assistant tab definitions
// -----------------------------------------------------------------------------

type AIAssist = {
  // Self-contained prompt the user pastes into the assistant's chat. The
  // assistant edits / creates the right config file and tells the user to
  // restart. URL + token are baked in.
  prompt: (ctx: { mcpUrl: string; token: string }) => string;
  // Optional one-click install deeplink. Cursor supports
  // `cursor://anysphere.cursor-deeplink/mcp/install?name=...&config=base64`.
  // Claude Code has no equivalent today; leave this off for tabs that don't
  // ship one.
  deeplink?: (ctx: { mcpUrl: string; token: string }) => { href: string; label: string };
};

type TabStep2 =
  | {
      // The assistant uses a JSON config file the user saves to disk.
      kind: 'download';
      filename: string;
      // Plain-language "save here" instructions (rendered as the body of step 2).
      saveAs: string;
      saveHint: string;
      buildConfig: (ctx: { mcpUrl: string; token: string }) => string;
      // When present, surfaces AI-assisted setup buttons above the manual
      // download. This is the recommended path for the user — most people
      // already have Claude Code or Cursor open, so paste-the-prompt is way
      // less fiddly than "find this folder, save this file, restart".
      aiAssist?: AIAssist;
    }
  | {
      // The assistant has a built-in connector UI; we just give the user the
      // URL + header to paste (no file).
      kind: 'instructions';
      heading: string;
      // Ordered steps to follow inside the assistant's own UI.
      steps: string[];
      // Optional copyable values shown below the steps.
      copyable?: { label: string; value: (ctx: { mcpUrl: string; token: string }) => string }[];
    };

type AssistantTab = {
  id: 'claude-code' | 'cursor' | 'claude-desktop';
  label: string;
  // Suggested name for the access key (cloud mode) — pre-fills the prompt.
  suggestedKeyName: string;
  // Step 2 changes per assistant (download a file vs. paste into a UI).
  step2: TabStep2;
  // Step 3 restart instructions in plain language.
  restartHint: string;
  // Optional small calm note shown at the bottom of just this tab.
  bottomNote?: string;
};

function buildJsonConfig(ctx: { mcpUrl: string; token: string }, includeType: boolean): string {
  const planner: Record<string, unknown> = {};
  if (includeType) planner.type = 'http';
  planner.url = ctx.mcpUrl;
  planner.headers = { Authorization: `Bearer ${ctx.token}` };
  return JSON.stringify({ mcpServers: { planner } }, null, 2);
}

// Setup prompt the user pastes into Claude Code. Self-contained: paths,
// JSON, restart hint, and a "preserve other servers" caveat for users who
// already have an .mcp.json with other entries.
function buildClaudeCodePrompt(ctx: { mcpUrl: string; token: string }): string {
  return `Please add my "planner" MCP server to Claude Code.

Edit \`.mcp.json\` at the root of the project you have open (create the file if it doesn't exist). Add or replace the "planner" entry inside the \`mcpServers\` object so the final file looks like this:

\`\`\`json
{
  "mcpServers": {
    "planner": {
      "type": "http",
      "url": "${ctx.mcpUrl}",
      "headers": {
        "Authorization": "Bearer ${ctx.token}"
      }
    }
  }
}
\`\`\`

If \`mcpServers\` already has other entries, keep them — only add or replace the "planner" key.

After saving, remind me to fully quit and reopen Claude Code. A reload-window isn't enough; MCP servers only re-init on a full restart.`;
}

// Setup prompt for Cursor. Cursor's schema does NOT use the "type": "http"
// field — every prior agent has tried to add it from muscle memory, so we
// explicitly warn against it here.
function buildCursorPrompt(ctx: { mcpUrl: string; token: string }): string {
  return `Please add my "planner" MCP server to Cursor.

Edit \`~/.cursor/mcp.json\` — create the file if it doesn't exist. On Windows the path is \`%USERPROFILE%\\.cursor\\mcp.json\`. Add or replace the "planner" entry inside the \`mcpServers\` object so the final file looks like this:

\`\`\`json
{
  "mcpServers": {
    "planner": {
      "url": "${ctx.mcpUrl}",
      "headers": {
        "Authorization": "Bearer ${ctx.token}"
      }
    }
  }
}
\`\`\`

If \`mcpServers\` already has other entries, keep them — only add or replace the "planner" key.

Important: do NOT add a \`"type"\` field to the planner entry. Cursor's mcp.json schema doesn't have one and adding it silently disables the server.

After saving, restart Cursor.`;
}

// Cursor one-click install deeplink. Format:
//   cursor://anysphere.cursor-deeplink/mcp/install?name=<NAME>&config=<BASE64>
// where the base64 payload is the *inner* server config object (no
// `mcpServers` wrapper). Cursor pops a confirmation UI; the user clicks
// Install and it's wired up.
function buildCursorDeeplink(ctx: { mcpUrl: string; token: string }): { href: string; label: string } {
  const config = {
    url: ctx.mcpUrl,
    headers: { Authorization: `Bearer ${ctx.token}` },
  };
  // btoa needs ASCII; the planner URL + bearer token are both ASCII so a
  // direct encode is safe. If we ever put non-ASCII in the config (we don't,
  // but for future-you), switch to `btoa(unescape(encodeURIComponent(...)))`.
  const b64 = btoa(JSON.stringify(config));
  const href = `cursor://anysphere.cursor-deeplink/mcp/install?name=planner&config=${encodeURIComponent(b64)}`;
  return { href, label: 'Install in Cursor (one click)' };
}

function tabsFor(mode: Mode): AssistantTab[] {
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      suggestedKeyName: 'Claude Code',
      step2: {
        kind: 'download',
        filename: '.mcp.json',
        saveAs:
          'Save this file as .mcp.json in your Claude Code project folder. (To use it everywhere, save it to your home folder as ~/.claude/.mcp.json instead.)',
        saveHint: 'The file goes in the root of whatever folder you open Claude Code from.',
        buildConfig: (ctx) => buildJsonConfig(ctx, true),
        aiAssist: {
          prompt: buildClaudeCodePrompt,
        },
      },
      restartHint:
        'Fully quit and reopen Claude Code. Reload-window isn\'t always enough — you need a full restart.',
      bottomNote:
        'Note: use the prompt or config file above. Claude Code\'s /mcp Authenticate button is not supported for this connection.',
    },
    {
      id: 'cursor',
      label: 'Cursor',
      suggestedKeyName: 'Cursor',
      step2: {
        kind: 'download',
        filename: 'mcp.json',
        saveAs:
          'Save this file as mcp.json inside a .cursor folder in your project. (To use it everywhere, save it to your home folder as ~/.cursor/mcp.json instead.)',
        saveHint: 'Cursor reads this file the next time it starts.',
        buildConfig: (ctx) => buildJsonConfig(ctx, false),
        aiAssist: {
          prompt: buildCursorPrompt,
          deeplink: buildCursorDeeplink,
        },
      },
      restartHint: 'Restart Cursor so it picks up the new config.',
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      suggestedKeyName: 'Claude Desktop',
      step2:
        mode === 'cloud'
          ? {
              kind: 'instructions',
              heading: 'Add a Custom Connector inside Claude Desktop',
              steps: [
                'Open Claude Desktop and go to Settings → Connectors.',
                'Click "Add custom connector".',
                'Paste in the URL and Authorization header shown below.',
                'Save and enable the connector.',
              ],
              copyable: [
                { label: 'URL', value: (ctx) => ctx.mcpUrl },
                { label: 'Authorization header', value: (ctx) => `Bearer ${ctx.token}` },
              ],
            }
          : {
              kind: 'download',
              filename: 'claude_desktop_config.json',
              saveAs:
                'Save this file as claude_desktop_config.json. On Windows it goes in %APPDATA%\\Claude\\, on macOS it goes in ~/Library/Application Support/Claude/.',
              saveHint:
                'Build the server first with `npm run build:server` so the file exists at the path below.',
              buildConfig: () =>
                JSON.stringify(
                  {
                    mcpServers: {
                      planner: {
                        command: 'node',
                        args: ['<absolute path>/server/dist/mcp/stdio.js'],
                        env: { DATA_DIR: '<absolute path>/server/data' },
                      },
                    },
                  },
                  null,
                  2,
                ),
            },
      restartHint:
        mode === 'cloud'
          ? 'Once the connector is enabled, Claude Desktop is connected — no restart needed.'
          : 'Fully quit and reopen Claude Desktop.',
    },
  ];
}

// -----------------------------------------------------------------------------
// Public entry points
// -----------------------------------------------------------------------------

export async function openAgentsModal(): Promise<void> {
  const existing = document.querySelector('#agents-modal');
  if (existing) existing.remove();
  const overlay = document.createElement('div');
  overlay.id = 'agents-modal';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal agents-modal" role="dialog" aria-modal="true" aria-labelledby="agents-modal-title">
      <header class="modal-header">
        <h2 id="agents-modal-title">Connect an assistant</h2>
        <button class="modal-close" type="button" aria-label="Close">&times;</button>
      </header>
      <div class="modal-body">
        <div class="agents-panel-host"></div>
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
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  const host = overlay.querySelector<HTMLElement>('.agents-panel-host')!;
  const panel = await renderAgentsPanelAsync({ variant: 'modal' });
  host.appendChild(panel);
}

export function renderAgentsPanel(opts: { variant: AgentsPanelVariant } = { variant: 'inline' }): HTMLElement {
  const host = document.createElement('div');
  host.className = `agents-panel agents-panel-${opts.variant} agents-panel-loading`;
  host.innerHTML = '<p class="muted small">Loading…</p>';
  void renderAgentsPanelAsync(opts).then((real) => {
    host.replaceWith(real);
  });
  return host;
}

export async function renderAgentsPanelAsync(
  opts: { variant: AgentsPanelVariant } = { variant: 'inline' },
): Promise<HTMLElement> {
  const mode: Mode = connection.getBackendMode();
  const mcpUrl = mcpApi.resolveMcpUrl();
  const serverUrl = connection.getServerUrl() || '(same origin as this page)';

  const initialLocalToken = mode === 'local' ? connection.getToken() : '';
  let cloudKeys: McpKey[] = [];
  if (mode === 'cloud') {
    try {
      const all = await mcpKeyApi.list();
      cloudKeys = all.filter((k) => k.name !== INTERNAL_BROWSER_KEY_NAME);
    } catch {
      cloudKeys = [];
    }
  }

  // Per-tab freshly-minted token (cloud mode). The raw token is only known
  // to the browser the moment it's minted; from then on we can fill it into
  // that tab's download/instructions until the panel is closed.
  const tabTokens = new Map<string, string>();
  // Map of tabId -> the McpKey row created in this session. Used so revoking
  // a freshly-minted key clears the wizard state without confusion.
  const tabKeyIds = new Map<string, string>();

  const tabs = tabsFor(mode);

  const root = document.createElement('div');
  root.className = `agents-panel agents-panel-${opts.variant}`;

  root.innerHTML = `
    <div class="agents-summary">
      <p class="agents-blurb">
        Connect Claude Code, Cursor, or Claude Desktop to your planner so your assistant can
        read and update tasks for you.
      </p>
      <ul class="agents-examples muted small">
        <li>"Add a task to call mom tomorrow."</li>
        <li>"What's on my list today?"</li>
        <li>"Move my workout to next week."</li>
      </ul>
    </div>

    <div class="agents-tabs" role="tablist">
      ${tabs
        .map(
          (t, i) => `
        <button
          type="button"
          role="tab"
          class="agents-tab${i === 0 ? ' is-active' : ''}"
          data-tab="${t.id}"
          aria-selected="${i === 0 ? 'true' : 'false'}"
        >${t.label}</button>
      `,
        )
        .join('')}
    </div>

    <div class="agents-tab-panels">
      ${tabs
        .map(
          (t, i) => `
        <div class="agents-tab-panel${i === 0 ? ' is-active' : ''}" data-tab-panel="${t.id}">
          <div data-wizard="${t.id}"></div>
        </div>
      `,
        )
        .join('')}
    </div>

    <div data-connected-assistants></div>

    <details class="agents-details">
      <summary>Technical details (for debugging)</summary>
      <div class="agents-details-body">
        <dl class="agents-kv">
          <dt>MCP URL</dt>
          <dd class="agents-copy-row">
            <code class="agents-code">${escapeHtml(mcpUrl)}</code>
            <button type="button" class="ghost small" data-copy="${escapeAttr(mcpUrl)}">Copy</button>
          </dd>
          <dt>Server URL</dt>
          <dd><code class="agents-code">${escapeHtml(serverUrl)}</code></dd>
          <dt>Server status</dt>
          <dd>
            <div class="agents-status" data-health="checking">
              <span class="agents-status-dot" aria-hidden="true"></span>
              <span class="agents-status-label">Checking…</span>
            </div>
          </dd>
        </dl>

        <h4>What your assistant can do <span class="muted small" data-tool-count></span></h4>
        <div class="agents-tools" data-tools>
          <p class="muted small">Loading…</p>
        </div>

        <h4>Recent activity <span class="muted small" data-activity-badge>checking…</span></h4>
        <p class="muted small">
          When a connected assistant takes an action, it shows up here. Empty?
          The assistant isn't fully connected yet — re-check the file you saved and that you restarted it.
        </p>
        <div class="agents-activity" data-activity>
          <p class="muted small">Waiting for activity…</p>
        </div>

        <h4>Tips</h4>
        <ul class="muted small agents-tips-list">
          ${
            mode === 'cloud'
              ? `
                <li>Each assistant should have its own key, so you can revoke just one without affecting the others.</li>
                <li>The full key is shown <strong>once</strong> at creation. If you lose it, just create a new one — there's no "show me again" button.</li>
                <li>Revoking a key takes effect immediately.</li>
              `
              : `
                <li>Rotate the access token with <code>npm run rotate-token</code> in <code>server/</code>, then update it in the connect screen.</li>
                <li>To expose this to a hosted assistant, put an HTTPS tunnel (Cloudflare Tunnel, ngrok, Tailscale Funnel) in front of port <code>4317</code> and use that URL.</li>
              `
          }
        </ul>
      </div>
    </details>
  `;

  // ---------------------------------------------------------------------------
  // Tab switching
  // ---------------------------------------------------------------------------
  const tabButtons = root.querySelectorAll<HTMLButtonElement>('.agents-tab');
  const tabPanels = root.querySelectorAll<HTMLElement>('.agents-tab-panel');
  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabButtons.forEach((t) => {
        t.classList.remove('is-active');
        t.setAttribute('aria-selected', 'false');
      });
      tabPanels.forEach((p) => p.classList.remove('is-active'));
      btn.classList.add('is-active');
      btn.setAttribute('aria-selected', 'true');
      const id = btn.dataset.tab!;
      root.querySelector(`[data-tab-panel="${id}"]`)?.classList.add('is-active');
    });
  });

  // ---------------------------------------------------------------------------
  // Per-tab wizard
  // ---------------------------------------------------------------------------
  const renderConnectedList = () => {
    const host = root.querySelector<HTMLElement>('[data-connected-assistants]');
    if (!host) return;
    if (mode !== 'cloud' || cloudKeys.length === 0) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = `
      <section class="agents-connected">
        <h3 class="agents-connected-title">
          Connected assistants
          <span class="muted small">${cloudKeys.filter((k) => !k.revokedAt).length} active</span>
        </h3>
        <ul class="planner-list">
          ${cloudKeys
            .map(
              (key) => `
                <li class="planner-row" data-key-id="${escapeAttr(key.id)}">
                  <div class="planner-row-main">
                    <span class="planner-name">${escapeHtml(key.name)}</span>
                    <span class="muted small">
                      Added ${new Date(key.createdAt).toLocaleDateString()}${
                        key.lastUsedAt
                          ? ` · last used ${new Date(key.lastUsedAt).toLocaleDateString()}`
                          : ' · never used'
                      }${key.revokedAt ? ' · <strong>revoked</strong>' : ''}
                    </span>
                  </div>
                  <div class="planner-row-actions">
                    <button type="button" data-action="revoke" class="danger"${key.revokedAt ? ' disabled' : ''}>
                      ${key.revokedAt ? 'Revoked' : 'Revoke'}
                    </button>
                  </div>
                </li>
              `,
            )
            .join('')}
        </ul>
      </section>
    `;
    host.querySelectorAll<HTMLElement>('[data-key-id]').forEach((row) => {
      row
        .querySelector<HTMLButtonElement>('[data-action="revoke"]')
        ?.addEventListener('click', async () => {
          const id = row.dataset.keyId;
          if (!id) return;
          const confirmed = await openConfirm({
            title: 'Revoke this key?',
            message:
              'The assistant using this key will lose access to your planner the next time it tries. You can always create a new key later.',
            confirmLabel: 'Revoke',
          });
          if (!confirmed) return;
          try {
            await mcpKeyApi.revoke(id);
            cloudKeys = cloudKeys.map((k) =>
              k.id === id ? { ...k, revokedAt: new Date().toISOString() } : k,
            );
            // If the revoked key was a freshly-minted one in any wizard,
            // clear that wizard's state so the user can create another.
            for (const [tabId, keyId] of tabKeyIds.entries()) {
              if (keyId === id) {
                tabKeyIds.delete(tabId);
                tabTokens.delete(tabId);
                renderWizard(tabId);
              }
            }
            renderConnectedList();
            await showToast({ message: 'Key revoked.' });
          } catch (err) {
            await showToast({ message: 'Could not revoke: ' + (err as Error).message });
          }
        });
    });
  };

  const renderWizard = (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const host = root.querySelector<HTMLElement>(`[data-wizard="${tabId}"]`);
    if (!host) return;

    const token = mode === 'local' ? initialLocalToken : tabTokens.get(tabId) ?? '';
    const hasKey = Boolean(token);
    const ctx = { mcpUrl, token };

    // Step 1
    const step1Body =
      mode === 'cloud'
        ? hasKey
          ? `
            <div class="wiz-step-status wiz-step-status-done">
              <span class="wiz-status-icon" aria-hidden="true">✓</span>
              <div>
                <div class="wiz-status-title">Key created</div>
                <div class="muted small">Saved as "${escapeHtml(tab.suggestedKeyName)}". You can revoke it anytime from the list below.</div>
              </div>
            </div>
          `
          : `
            <p class="muted small">
              An access key lets ${escapeHtml(tab.label)} talk to your planner.
              Each assistant should have its own key so you can revoke just one if you stop using it.
            </p>
            <button type="button" class="primary" data-action="create-key">+ Create key</button>
          `
        : initialLocalToken
          ? `
            <div class="wiz-step-status wiz-step-status-done">
              <span class="wiz-status-icon" aria-hidden="true">✓</span>
              <div>
                <div class="wiz-status-title">Access token already set</div>
                <div class="muted small">Your local server printed this token on first boot. Use the connect screen if you need to change it.</div>
              </div>
            </div>
          `
          : `
            <p class="muted small">
              No access token set yet. Click below to enter the one your local server printed on first boot.
            </p>
            <button type="button" class="primary" data-action="open-connect">Open connect screen</button>
          `;

    // Step 2
    let step2Body = '';
    if (tab.step2.kind === 'download') {
      const config = hasKey ? tab.step2.buildConfig(ctx) : '';
      const ai = tab.step2.aiAssist;
      const deeplink = ai?.deeplink && hasKey ? ai.deeplink(ctx) : undefined;
      const aiBlock = ai
        ? `
          <p class="muted small">
            Paste this prompt into ${escapeHtml(tab.label)} and it'll edit the config file for you.
            ${deeplink ? ' Or use the one-click install button to skip the chat entirely.' : ''}
          </p>
          <div class="wiz-action-row">
            ${
              deeplink
                ? `<a href="${escapeAttr(deeplink.href)}" class="primary" data-deeplink="${escapeAttr(tab.id)}">↗ ${escapeHtml(deeplink.label)}</a>`
                : ''
            }
            <button type="button" class="primary" data-action="copy-prompt" ${hasKey ? '' : 'disabled'}>
              📋 Copy setup prompt
            </button>
            ${
              hasKey
                ? ''
                : `<span class="muted small">${mode === 'cloud' ? 'Create a key first.' : 'Set your access token first.'}</span>`
            }
          </div>
          <details class="wiz-manual">
            <summary>Or do it manually</summary>
            <p>${escapeHtml(tab.step2.saveAs)}</p>
            <div class="wiz-action-row">
              <button type="button" class="ghost" data-action="download" ${hasKey ? '' : 'disabled'}>
                ⬇ Download ${escapeHtml(tab.step2.filename)}
              </button>
            </div>
            <p class="muted small">Or paste this into <code>${escapeHtml(tab.step2.filename)}</code> by hand:</p>
            <div class="agents-snippet">
              <pre><code>${escapeHtml(config || tab.step2.buildConfig({ mcpUrl, token: '<your-key-here>' }))}</code></pre>
              ${hasKey ? '<button type="button" class="ghost small" data-action="copy-config">Copy</button>' : ''}
            </div>
          </details>
        `
        : `
          <p>${escapeHtml(tab.step2.saveAs)}</p>
          <div class="wiz-action-row">
            <button type="button" class="primary" data-action="download" ${hasKey ? '' : 'disabled'}>
              ⬇ Download ${escapeHtml(tab.step2.filename)}
            </button>
            ${hasKey ? '' : `<span class="muted small">${mode === 'cloud' ? 'Create a key first.' : 'Set your access token first.'}</span>`}
          </div>
          <details class="wiz-manual">
            <summary>Show manual config</summary>
            <p class="muted small">Or paste this into <code>${escapeHtml(tab.step2.filename)}</code> by hand:</p>
            <div class="agents-snippet">
              <pre><code>${escapeHtml(config || tab.step2.buildConfig({ mcpUrl, token: '<your-key-here>' }))}</code></pre>
              ${hasKey ? '<button type="button" class="ghost small" data-action="copy-config">Copy</button>' : ''}
            </div>
          </details>
        `;
      step2Body = aiBlock;
    } else {
      const copyValues =
        tab.step2.copyable?.map((c) => ({ label: c.label, value: hasKey ? c.value(ctx) : '' })) ?? [];
      step2Body = `
        <p><strong>${escapeHtml(tab.step2.heading)}</strong></p>
        <ol class="wiz-steps">
          ${tab.step2.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
        </ol>
        ${
          copyValues.length
            ? `
              <dl class="agents-kv">
                ${copyValues
                  .map(
                    (cv) => `
                      <dt>${escapeHtml(cv.label)}</dt>
                      <dd class="agents-copy-row">
                        <code class="agents-code">${escapeHtml(cv.value || '(create a key first)')}</code>
                        ${cv.value ? `<button type="button" class="ghost small" data-copy="${escapeAttr(cv.value)}">Copy</button>` : ''}
                      </dd>
                    `,
                  )
                  .join('')}
              </dl>
            `
            : ''
        }
      `;
    }

    host.innerHTML = `
      <ol class="wiz">
        <li class="wiz-step" data-step="1">
          <div class="wiz-num">1</div>
          <div class="wiz-body">
            <h4>${mode === 'cloud' ? 'Create an access key' : 'Your access token'}</h4>
            ${step1Body}
          </div>
        </li>
        <li class="wiz-step" data-step="2">
          <div class="wiz-num">2</div>
          <div class="wiz-body">
            <h4>${tab.step2.kind === 'download' ? 'Download your config file' : 'Add it to ' + escapeHtml(tab.label)}</h4>
            ${step2Body}
          </div>
        </li>
        <li class="wiz-step" data-step="3">
          <div class="wiz-num">3</div>
          <div class="wiz-body">
            <h4>Restart ${escapeHtml(tab.label)}</h4>
            <p class="muted small">${escapeHtml(tab.restartHint)}</p>
          </div>
        </li>
      </ol>
      ${
        tab.bottomNote
          ? `<p class="wiz-bottom-note muted small">${escapeHtml(tab.bottomNote)}</p>`
          : ''
      }
    `;

    // Wire step 1 buttons
    host.querySelector<HTMLButtonElement>('[data-action="create-key"]')?.addEventListener('click', async () => {
      try {
        const result = await mcpKeyApi.create(tab.suggestedKeyName);
        tabTokens.set(tabId, result.token);
        tabKeyIds.set(tabId, result.key.id);
        cloudKeys = [result.key, ...cloudKeys];
        renderWizard(tabId);
        renderConnectedList();
        await showToast({ message: 'Key created. Now download your config file.' });
      } catch (err) {
        await showToast({ message: 'Could not create key: ' + (err as Error).message });
      }
    });
    host.querySelector<HTMLButtonElement>('[data-action="open-connect"]')?.addEventListener('click', () => {
      openConnectScreen();
    });

    // Wire step 2 buttons
    host.querySelector<HTMLButtonElement>('[data-action="download"]')?.addEventListener('click', () => {
      if (!hasKey || tab.step2.kind !== 'download') return;
      downloadFile(tab.step2.filename, tab.step2.buildConfig(ctx));
    });
    host.querySelector<HTMLButtonElement>('[data-action="copy-config"]')?.addEventListener('click', (event) => {
      if (!hasKey || tab.step2.kind !== 'download') return;
      copyWithFeedback(event.currentTarget as HTMLButtonElement, tab.step2.buildConfig(ctx));
    });
    host.querySelector<HTMLButtonElement>('[data-action="copy-prompt"]')?.addEventListener('click', (event) => {
      if (!hasKey || tab.step2.kind !== 'download' || !tab.step2.aiAssist) return;
      copyWithFeedback(
        event.currentTarget as HTMLButtonElement,
        tab.step2.aiAssist.prompt(ctx),
      );
    });
    host.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', () => copyWithFeedback(btn, btn.dataset.copy ?? ''));
    });
  };

  // Initial render of every wizard
  tabs.forEach((t) => renderWizard(t.id));
  renderConnectedList();

  // ---------------------------------------------------------------------------
  // MCP URL copy in the technical details
  // ---------------------------------------------------------------------------
  root.querySelectorAll<HTMLButtonElement>('.agents-details [data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copyWithFeedback(btn, btn.dataset.copy ?? ''));
  });

  // ---------------------------------------------------------------------------
  // Health check
  // ---------------------------------------------------------------------------
  const status = root.querySelector<HTMLElement>('.agents-status');
  const label = root.querySelector<HTMLElement>('.agents-status-label');
  void (async () => {
    const healthy = await mcpApi.health();
    if (!status || !label) return;
    status.dataset.health = healthy ? 'ok' : 'down';
    label.textContent = healthy ? 'Reachable' : 'Not responding';
  })();

  // ---------------------------------------------------------------------------
  // Live tool list
  // ---------------------------------------------------------------------------
  const toolsHost = root.querySelector<HTMLElement>('[data-tools]');
  const toolCountLabel = root.querySelector<HTMLElement>('[data-tool-count]');
  void (async () => {
    try {
      const info = await mcpApi.info();
      if (toolCountLabel) toolCountLabel.textContent = `(${info.toolCount} actions)`;
      if (toolsHost) toolsHost.innerHTML = renderToolList(info.tools);
    } catch (err) {
      if (toolsHost) {
        toolsHost.innerHTML = `<p class="muted small">Could not load tool list: ${escapeHtml(
          (err as Error).message,
        )}</p>`;
      }
    }
  })();

  // ---------------------------------------------------------------------------
  // Live activity feed
  // ---------------------------------------------------------------------------
  const activityHost = root.querySelector<HTMLElement>('[data-activity]');
  const activityBadge = root.querySelector<HTMLElement>('[data-activity-badge]');
  let activityInterval: ReturnType<typeof setInterval> | null = null;
  const refreshActivity = async () => {
    try {
      const data = await mcpApi.activity();
      if (activityBadge) {
        activityBadge.textContent =
          data.recentCount > 0 ? `${data.recentCount} in last 30s` : 'idle';
      }
      if (activityHost) {
        activityHost.innerHTML = renderActivityList(data.entries);
      }
    } catch (err) {
      if (activityBadge) activityBadge.textContent = 'unavailable';
      if (activityHost) {
        activityHost.innerHTML = `<p class="muted small">Could not load recent activity: ${escapeHtml(
          (err as Error).message,
        )}</p>`;
      }
    }
  };
  void refreshActivity();
  activityInterval = setInterval(() => void refreshActivity(), 2500);

  const disconnect = () => {
    if (activityInterval) {
      clearInterval(activityInterval);
      activityInterval = null;
    }
  };
  root.addEventListener('DOMNodeRemovedFromDocument', disconnect);

  return root;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function renderActivityList(entries: McpActivityEntry[]): string {
  if (!entries.length) {
    return '<p class="muted small">No actions yet. Ask your assistant to list today, add a task, or update an item.</p>';
  }
  return `
    <ul class="agents-activity-list">
      ${entries
        .slice(0, 8)
        .map(
          (entry) => `
        <li class="agents-activity-item" data-ok="${entry.ok ? 'true' : 'false'}">
          <div class="agents-activity-main">
            <code>${escapeHtml(entry.tool)}</code>
            <span class="muted small">${formatRelative(entry.at)} · ${entry.durationMs} ms</span>
          </div>
          ${
            entry.ok
              ? '<span class="agents-activity-state">ok</span>'
              : `<span class="agents-activity-state">failed</span><div class="muted small">${escapeHtml(entry.error ?? 'Unknown error')}</div>`
          }
        </li>
      `,
        )
        .join('')}
    </ul>
  `;
}

function formatRelative(at: number): string {
  const delta = Math.max(0, Date.now() - at);
  if (delta < 1_000) return 'just now';
  if (delta < 60_000) return `${Math.round(delta / 1_000)}s ago`;
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m ago`;
  return new Date(at).toLocaleTimeString();
}

function renderToolList(tools: McpToolInfo[]): string {
  const groups: Record<string, McpToolInfo[]> = {};
  for (const t of tools) {
    (groups[t.category] ||= []).push(t);
  }
  const order: McpToolInfo['category'][] = ['capture', 'views', 'triage', 'boards', 'workspace', 'meta'];
  const labels: Record<McpToolInfo['category'], string> = {
    capture: 'Capture',
    views: 'Views',
    triage: 'Edit & triage',
    boards: 'Boards',
    workspace: 'Planners',
    meta: 'Meta',
  };
  return order
    .filter((cat) => groups[cat]?.length)
    .map(
      (cat) => `
      <div class="agents-tool-group">
        <h4>${labels[cat]}</h4>
        <ul class="agents-tool-list">
          ${groups[cat]
            .map(
              (t) => `
            <li>
              <code>${escapeHtml(t.name)}</code>
              <span class="muted small">${escapeHtml(t.description)}</span>
            </li>
          `,
            )
            .join('')}
        </ul>
      </div>
    `,
    )
    .join('');
}

function downloadFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyWithFeedback(btn: HTMLButtonElement, text: string): Promise<void> {
  if (!text) return;
  const original = btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied ✓';
    btn.disabled = true;
  } catch {
    btn.textContent = 'Copy failed';
  }
  setTimeout(() => {
    btn.textContent = original;
    btn.disabled = false;
  }, 1400);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}

// -----------------------------------------------------------------------------
// Sidebar connection chip
// -----------------------------------------------------------------------------

export type AgentsStatusChip = {
  element: HTMLElement;
  refresh: () => Promise<void>;
  stop: () => void;
};

export function mountAgentsStatusChip(opts: { onOpen: () => void }): AgentsStatusChip {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'agents-chip';
  el.dataset.health = 'checking';
  el.innerHTML = `
    <span class="agents-chip-dot" aria-hidden="true"></span>
    <span class="agents-chip-label">Agents</span>
    <span class="agents-chip-hint muted small">checking…</span>
  `;
  el.title = 'Connect an AI assistant to your planner';
  el.setAttribute('aria-label', 'Open agents panel');
  el.addEventListener('click', opts.onOpen);

  const labelHint = el.querySelector<HTMLElement>('.agents-chip-hint')!;

  let interval: ReturnType<typeof setInterval> | null = null;
  const refresh = async () => {
    const [healthy, activity] = await Promise.all([mcpApi.health(), mcpApi.activity().catch(() => null)]);
    el.dataset.health = healthy ? 'ok' : 'down';
    el.dataset.active = activity && activity.recentCount > 0 ? 'true' : 'false';
    labelHint.textContent = healthy
      ? activity && activity.recentCount > 0
        ? 'live'
        : 'connected'
      : 'offline';
  };

  void refresh();
  interval = setInterval(() => void refresh(), 15000);

  const stop = () => {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
  };
  window.addEventListener('beforeunload', stop);

  return { element: el, refresh, stop };
}
