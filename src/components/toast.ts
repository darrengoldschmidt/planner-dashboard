export type ToastOptions = {
  message: string;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs?: number;
};

let containerPromise: Promise<HTMLElement> | null = null;

async function getContainer(): Promise<HTMLElement> {
  if (containerPromise) return containerPromise;
  containerPromise = new Promise((resolve) => {
    const ready = () => {
      let el = document.querySelector<HTMLElement>('#toast-container');
      if (!el) {
        el = document.createElement('div');
        el.id = 'toast-container';
        el.className = 'toast-container';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
      }
      resolve(el);
    };
    if (document.body) ready();
    else document.addEventListener('DOMContentLoaded', ready, { once: true });
  });
  return containerPromise;
}

export async function showToast(options: ToastOptions): Promise<void> {
  const container = await getContainer();
  const toast = document.createElement('div');
  toast.className = 'toast';
  const duration = options.durationMs ?? 5000;

  const text = document.createElement('span');
  text.className = 'toast-message';
  text.textContent = options.message;
  toast.appendChild(text);

  let timer: number | null = null;
  const dismiss = () => {
    if (timer) window.clearTimeout(timer);
    toast.classList.add('toast-leaving');
    window.setTimeout(() => toast.remove(), 180);
  };

  if (options.actionLabel && options.onAction) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = options.actionLabel;
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      try {
        await options.onAction?.();
      } finally {
        dismiss();
      }
    });
    toast.appendChild(btn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss');
  closeBtn.innerHTML = '&times;';
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', dismiss);
  toast.appendChild(closeBtn);

  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('toast-enter'));
  timer = window.setTimeout(dismiss, duration);
}
