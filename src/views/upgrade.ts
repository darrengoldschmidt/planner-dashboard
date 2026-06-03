type BillingCycle = 'monthly' | 'yearly';

const MONTHLY_CHECKOUT_URL = cleanEnv(import.meta.env.VITE_STRIPE_PRO_MONTHLY_URL);
const YEARLY_CHECKOUT_URL = cleanEnv(import.meta.env.VITE_STRIPE_PRO_YEARLY_URL);
const FALLBACK_CHECKOUT_URL = cleanEnv(import.meta.env.VITE_STRIPE_UPGRADE_URL);
const CUSTOMER_PORTAL_URL = cleanEnv(import.meta.env.VITE_STRIPE_CUSTOMER_PORTAL_URL);
const CONTACT_URL = cleanEnv(import.meta.env.VITE_STRIPE_CONTACT_URL) || 'mailto:billing@example.com?subject=Planner%20Enterprise';
const MONTHLY_PRICE_LABEL = cleanEnv(import.meta.env.VITE_STRIPE_PRO_MONTHLY_PRICE_LABEL) || '$9/mo';
const YEARLY_PRICE_LABEL = cleanEnv(import.meta.env.VITE_STRIPE_PRO_YEARLY_PRICE_LABEL) || '$90/yr';

const proFeatures = [
  'Unlimited planners and boards',
  'Calendar and Gmail planning workflows',
  'Agent access through the planner MCP server',
  'Full wins history and review insights',
  'Priority export and restore workflows',
];

const freeFeatures = [
  'Quick capture and raw inbox',
  'Today, matrix, projects, waiting, and cleanup',
  'Local or cloud storage mode',
  'JSON backup and restore',
];

const enterpriseFeatures = [
  'Custom onboarding',
  'Deployment and OAuth setup help',
  'Workflow design for teams',
  'Security and admin planning',
];

const comparisonRows = [
  ['Daily planning', '3 pinned priorities', '3 pinned priorities with Pro review cues'],
  ['Boards', 'Personal kanban', 'Unlimited visual planning spaces'],
  ['Integrations', 'Manual setup', 'Google, MCP, and billing-ready workflows'],
  ['History', 'Core task history', 'Long-term wins and planning history'],
  ['Support path', 'Community/self-serve', 'Priority setup help'],
];

const faqItems: Array<{ q: string; a: string }> = [
  {
    q: 'Can I cancel anytime?',
    a: 'Yes. Subscriptions are managed through Stripe — you can cancel from the customer portal and keep Pro through the end of the billing period.',
  },
  {
    q: 'What happens to my data if I downgrade?',
    a: 'Your tasks, boards, and history stay intact. Pro-only views become read-only, and you can re-enable them by resubscribing or by exporting a JSON backup.',
  },
  {
    q: 'Can I switch between monthly and yearly?',
    a: 'You can switch at any time from the Stripe customer portal. Yearly billing saves roughly 17% versus paying monthly.',
  },
  {
    q: 'Do you offer team or education pricing?',
    a: 'Yes. Use the Enterprise contact link for team rollouts, education discounts, or hands-on setup for Google and Supabase.',
  },
];

function cleanEnv(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function splitPrice(label: string): { amount: string; suffix: string } {
  const match = label.match(/^(\$?\s*[\d.,]+)\s*(.*)$/);
  if (!match) return { amount: label, suffix: '' };
  const suffix = match[2].replace(/^\/\s*/, '').trim();
  return { amount: match[1].trim(), suffix: suffix ? `/ ${suffix}` : '' };
}

function priceBlock(cycle: BillingCycle): string {
  const label = cycle === 'yearly' ? YEARLY_PRICE_LABEL : MONTHLY_PRICE_LABEL;
  const { amount, suffix } = splitPrice(label);
  const sub =
    cycle === 'yearly'
      ? 'Billed annually · Cancel anytime'
      : 'Billed monthly · Cancel anytime';
  return `
    <div class="upgrade-price-amount">${amount}<span>${suffix}</span></div>
    <div class="upgrade-price-sub">${sub}</div>
  `;
}

const checkIcon = `<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M16.5 5.5 8 14 3.5 9.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function featureList(items: string[]): string {
  return `
    <ul class="upgrade-feature-list">
      ${items.map((feature) => `<li><span class="upgrade-feature-icon">${checkIcon}</span><span>${feature}</span></li>`).join('')}
    </ul>
  `;
}

export async function renderUpgrade() {
  const root = document.createElement('section');
  root.className = 'stack view-upgrade';

  const params = currentHashParams();
  const checkoutState = params.get('checkout');
  const initialCycle: BillingCycle = YEARLY_CHECKOUT_URL ? 'yearly' : 'monthly';

  root.innerHTML = `
    <header class="upgrade-header">
      <span class="upgrade-eyebrow">Planner Pro</span>
      <h1>Upgrade when the planner becomes part of your day.</h1>
      <p class="upgrade-lede">Keep the free workflow calm and useful, then unlock the deeper planning layer when you want cloud habits, integrations, and agent access doing more of the lift.</p>
      ${renderCheckoutNotice(checkoutState)}
    </header>

    <div class="upgrade-billing-row">
      <div class="upgrade-cycle-toggle" role="group" aria-label="Billing cycle">
        <button type="button" data-cycle="monthly" aria-pressed="${initialCycle === 'monthly'}">Monthly</button>
        <button type="button" data-cycle="yearly" aria-pressed="${initialCycle === 'yearly'}">Yearly</button>
      </div>
      <span class="upgrade-cycle-hint">Save 17% with yearly</span>
    </div>

    <section class="upgrade-hero">
      <article class="upgrade-plan-card upgrade-plan-free">
        <div class="upgrade-plan-head">
          <div class="upgrade-plan-title-row">
            <h2>Free</h2>
          </div>
          <p class="upgrade-plan-tag">For personal capture and review.</p>
        </div>
        <div class="upgrade-price">
          <div class="upgrade-price-amount">$0<span>forever</span></div>
          <div class="upgrade-price-sub">No card required</div>
        </div>
        <button type="button" class="button-like upgrade-current" disabled aria-disabled="true">Your current plan</button>
        ${featureList(freeFeatures)}
      </article>

      <article class="upgrade-plan-card upgrade-plan-pro">
        <div class="upgrade-plan-head">
          <div class="upgrade-plan-title-row">
            <h2>Pro</h2>
            <span class="upgrade-badge">Most popular</span>
          </div>
          <p class="upgrade-plan-tag">Your operating system for work, follow-ups, and weekly momentum.</p>
        </div>
        <div class="upgrade-price" id="upgrade-price">${priceBlock(initialCycle)}</div>
        <div class="upgrade-actions">
          <a id="upgrade-checkout" class="button-like primary" href="${checkoutUrlFor(initialCycle)}" target="_blank" rel="noreferrer">Upgrade with Stripe</a>
          ${CUSTOMER_PORTAL_URL ? `<a class="button-like ghost" href="${CUSTOMER_PORTAL_URL}" target="_blank" rel="noreferrer">Manage subscription</a>` : ''}
        </div>
        ${featureList(proFeatures)}
      </article>

      <article class="upgrade-plan-card upgrade-plan-enterprise">
        <div class="upgrade-plan-head">
          <div class="upgrade-plan-title-row">
            <h2>Enterprise</h2>
          </div>
          <p class="upgrade-plan-tag">Shared planning, managed rollout, and hands-on setup.</p>
        </div>
        <div class="upgrade-price">
          <div class="upgrade-price-amount upgrade-price-amount--text">Custom</div>
          <div class="upgrade-price-sub">Tailored to your team</div>
        </div>
        <a class="button-like ghost" href="${CONTACT_URL}" target="_blank" rel="noreferrer">Contact sales</a>
        ${featureList(enterpriseFeatures)}
      </article>
    </section>

    <section class="upgrade-comparison">
      <div class="upgrade-comparison-header">
        <h2>Compare plans</h2>
        <p class="muted small">A quick scan of what changes when Pro is wired to your Stripe subscription.</p>
      </div>
      <div class="upgrade-table" role="table" aria-label="Plan comparison">
        <div role="row" class="upgrade-table-head">
          <span role="columnheader">Feature</span>
          <span role="columnheader">Free</span>
          <span role="columnheader">Pro</span>
        </div>
        ${comparisonRows
          .map(
            ([feature, free, pro]) => `
          <div role="row">
            <span role="cell" class="upgrade-table-feature">${feature}</span>
            <span role="cell">${free}</span>
            <span role="cell"><strong>${pro}</strong></span>
          </div>`,
          )
          .join('')}
      </div>
    </section>

    <section class="upgrade-faq">
      <div class="upgrade-faq-header">
        <span class="upgrade-eyebrow">FAQ</span>
        <h2>Common questions</h2>
      </div>
      <div class="upgrade-faq-list">
        ${faqItems
          .map(
            ({ q, a }) => `
          <details class="upgrade-faq-item">
            <summary>${q}<span class="upgrade-faq-icon" aria-hidden="true"></span></summary>
            <p>${a}</p>
          </details>`,
          )
          .join('')}
      </div>
    </section>
  `;

  wireBillingToggle(root, initialCycle);
  guardMissingCheckout(root);
  return root;
}

function currentHashParams(): URLSearchParams {
  const query = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(query);
}

function renderCheckoutNotice(state: string | null): string {
  if (state === 'success') {
    return '<div class="upgrade-notice is-success">Payment received. Your subscription is recorded in Stripe; feature gating can be connected next.</div>';
  }
  if (state === 'cancelled' || state === 'canceled') {
    return '<div class="upgrade-notice">Checkout was cancelled. You can come back to this page any time.</div>';
  }
  return '';
}

function checkoutUrlFor(cycle: BillingCycle): string {
  if (cycle === 'yearly') return YEARLY_CHECKOUT_URL || FALLBACK_CHECKOUT_URL || MONTHLY_CHECKOUT_URL;
  return MONTHLY_CHECKOUT_URL || FALLBACK_CHECKOUT_URL || YEARLY_CHECKOUT_URL;
}

function wireBillingToggle(root: HTMLElement, initialCycle: BillingCycle): void {
  let selected = initialCycle;
  const priceEl = root.querySelector<HTMLElement>('#upgrade-price')!;
  const checkout = root.querySelector<HTMLAnchorElement>('#upgrade-checkout')!;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-cycle]'));

  const render = () => {
    priceEl.innerHTML = priceBlock(selected);
    checkout.href = checkoutUrlFor(selected);
    buttons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.cycle === selected));
    });
    guardMissingCheckout(root);
  };

  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      selected = button.dataset.cycle === 'yearly' ? 'yearly' : 'monthly';
      render();
    });
  });
}

function guardMissingCheckout(root: HTMLElement): void {
  const checkout = root.querySelector<HTMLAnchorElement>('#upgrade-checkout');
  if (!checkout) return;
  const rawHref = checkout.getAttribute('href') ?? '';
  const hasUrl = rawHref.startsWith('http://') || rawHref.startsWith('https://') || rawHref.startsWith('mailto:');
  checkout.classList.toggle('is-disabled', !hasUrl);
  checkout.setAttribute('aria-disabled', String(!hasUrl));
  if (!hasUrl) {
    checkout.href = '#';
    checkout.title = 'Add a Stripe checkout or payment link URL in your Vite env vars.';
    checkout.addEventListener('click', preventMissingCheckout);
  } else {
    checkout.removeEventListener('click', preventMissingCheckout);
    checkout.removeAttribute('title');
  }
}

function preventMissingCheckout(event: MouseEvent): void {
  event.preventDefault();
}
