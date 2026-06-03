import { emailApi, settingsApi, workspaceApi } from '../api';
import { itemStore } from '../state/itemStore';
import { showToast } from '../components/toast';
import { fetchTrackedThreads, isSignedIn, scanInboxYouOweReply, signOutGoogle } from '../gmail';
import { getCachedGoogleStatus, refreshGoogleStatus, startGoogleConnect } from '../google';
import type { EmailThread } from '../types';

export async function renderEmail(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-email';
  const [settings, workspace, localCache] = await Promise.all([
    settingsApi.get(),
    workspaceApi.getActive(),
    emailApi.list(),
  ]);
  const workspaceId = workspace.id;
  const trackingLabel = workspace.gmailTrackingLabel ?? 'STARRED';
  await refreshGoogleStatus(workspaceId);
  const googleStatus = getCachedGoogleStatus(workspaceId);
  const isConfigured = googleStatus.configured;
  const isConnected = googleStatus.connected;

  root.innerHTML = `
    <header class="view-header">
      <h1>Emails</h1>
      <p class="muted">Pull emails you care about out of Gmail and turn them into follow-ups you\u2019ll actually remember.</p>
    </header>
    <div class="card how-strip small muted">
      <strong>How this works:</strong> Each planner has its own Google connection, so you can use a work account in one planner and a personal account in another. Connect once per planner \u2014 this page shows emails with your tracking label (default: Starred) and gives each one a button to turn into a reminder in <em>Waiting</em>. Nothing is sent or deleted.
    </div>
    <div class="card stack gap-sm">
      <div class="row gap-sm wrap">
        <button id="gmail-signin" class="primary"${isConfigured ? '' : ' disabled title="Google login isn\u2019t set up on this planner server. See Settings."'}>${isSignedIn(workspaceId) ? 'Refresh from Gmail' : 'Connect Google'}</button>
        <button id="gmail-signout" title="Disconnect Google for this planner"${isConnected ? '' : ' hidden'}>Disconnect</button>
        <button id="scan-owe" title="Scan your inbox for conversations you haven\u2019t replied to in a while"${isConnected ? '' : ' disabled'}>Find emails I owe a reply on</button>
      </div>
      <p class="muted small">
        Planner: <strong>${escape(workspace.name)}</strong> \u00b7
        Tracking label: <code>${escape(trackingLabel)}</code>
        ${
          !isConfigured
            ? '\u00b7 <span class="warn">Google login isn\u2019t set up on this planner server.</span>'
            : isConnected && googleStatus.email
              ? `\u00b7 connected as <strong>${escape(googleStatus.email)}</strong>`
              : '\u00b7 not connected yet'
        }
      </p>
    </div>
    <div id="email-list" class="stack gap"></div>
  `;
  const list = root.querySelector<HTMLElement>('#email-list')!;
  const renderThreads = (threads: EmailThread[]) => {
    list.innerHTML = '';
    if (!threads.length) {
      list.innerHTML = `
        <section class="card empty-state">
          <h2>No email conversations loaded yet for "${escape(workspace.name)}".</h2>
          <p class="muted">${
            isConfigured
              ? isConnected
                ? 'Star or label some emails in Gmail with <code>' +
                  escape(trackingLabel) +
                  '</code>, then click <strong>Refresh from Gmail</strong>.'
                : 'Click <strong>Connect Google</strong> above, then star or label some emails in Gmail and come back.'
              : 'Google login isn\u2019t set up on this planner server. See Settings.'
          }</p>
        </section>
      `;
      return;
    }
    threads.forEach((thread) => {
      const card = document.createElement('article');
      card.className = 'card email-card';
      card.innerHTML = `
        <h3>${escape(thread.subject)}</h3>
        <p class="muted">From ${escape(thread.from)} \u00b7 ${escape(thread.date)}</p>
        <p>${escape(thread.snippet)}</p>
        <div class="row gap-sm">
          <button data-thread-id="${thread.id}" class="primary" title="Create a reminder in the Waiting section so you don\u2019t forget">Turn into a follow-up</button>
        </div>
      `;
      card.querySelector('button')!.addEventListener('click', async () => {
        await itemStore.create({
          title: thread.subject,
          kind: 'followup',
          status: 'waiting',
          people: [thread.from],
          waitingSince: new Date().toISOString(),
          gmailThreadId: thread.id,
          notes: `From email: ${thread.snippet}`,
        });
        await showToast({ message: `Added "${thread.subject}" to Waiting.` });
        await onChange();
      });
      list.appendChild(card);
    });
  };
  renderThreads(localCache);

  root.querySelector('#gmail-signin')!.addEventListener('click', async () => {
    if (!isConnected) {
      // Full-page redirect to Google's consent screen.
      startGoogleConnect(workspaceId, `${window.location.origin}${window.location.pathname}#email?gconnected=1`);
      return;
    }
    try {
      const threads = await fetchTrackedThreads(workspaceId, trackingLabel);
      await emailApi.upsertMany(threads);
      renderThreads(threads);
      await showToast({
        message: `Loaded ${threads.length} email${threads.length === 1 ? '' : 's'} for ${workspace.name}.`,
      });
    } catch (error) {
      window.alert((error as Error).message);
    }
  });
  root.querySelector('#gmail-signout')!.addEventListener('click', async () => {
    await signOutGoogle(workspaceId);
    await showToast({ message: 'Disconnected from Google.' });
    await onChange();
  });
  root.querySelector('#scan-owe')!.addEventListener('click', async () => {
    try {
      const owe = await scanInboxYouOweReply(workspaceId, settings.waitingQuietDays);
      await emailApi.upsertMany(owe);
      renderThreads(owe);
    } catch (error) {
      window.alert((error as Error).message);
    }
  });

  return root;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
