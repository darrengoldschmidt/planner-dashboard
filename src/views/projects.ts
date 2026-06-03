import { itemStore } from '../state/itemStore';
import { createItemCard } from '../components/itemCard';
import { createLogWinChip } from '../components/logWinChip';

export async function renderProjects(onChange: () => Promise<void>) {
  const root = document.createElement('section');
  root.className = 'stack gap view-projects';
  const items = (await itemStore.list()).filter((item) => item.kind === 'project');
  const allTags = [...new Set(items.flatMap((item) => item.tags))].sort();

  root.innerHTML = `
    <header class="view-header view-header-with-action">
      <div class="view-header-text">
        <h1>Projects</h1>
        <p class="muted">Bigger things that take more than one sitting. Think: a class paper, a trip you're planning, a side hustle.</p>
      </div>
      <div class="view-header-actions" data-role="log-win-slot"></div>
    </header>
    <div class="card filter-bar row gap-sm wrap">
      <label class="inline-field">
        <span class="muted">Show</span>
        <select id="status-filter" title="Filter by what state the project is in">
          <option value="">All projects</option>
          <option value="active">Only in progress</option>
          <option value="waiting">Only waiting on someone</option>
          <option value="snoozed">Only hidden until later</option>
          <option value="parked">Only on hold</option>
          <option value="done">Only finished</option>
        </select>
      </label>
      <label class="inline-field">
        <span class="muted">Tag</span>
        <select id="tag-filter" title="Filter by tag you added with #">
          <option value="">All tags</option>
          ${allTags.map((tag) => `<option value="${escape(tag)}">#${escape(tag)}</option>`).join('')}
        </select>
      </label>
      <label class="inline-field grow">
        <span class="muted">Search</span>
        <input id="text-filter" type="search" placeholder="Type to find a project by name\u2026" />
      </label>
    </div>
    <div id="project-list" class="stack gap"></div>
  `;
  const logWinSlot = root.querySelector<HTMLElement>('[data-role="log-win-slot"]');
  if (logWinSlot) {
    logWinSlot.appendChild(createLogWinChip({ onLogged: onChange }));
  }

  const list = root.querySelector<HTMLElement>('#project-list')!;
  const statusFilter = root.querySelector<HTMLSelectElement>('#status-filter')!;
  const tagFilter = root.querySelector<HTMLSelectElement>('#tag-filter')!;
  const textFilter = root.querySelector<HTMLInputElement>('#text-filter')!;

  const paint = () => {
    list.innerHTML = '';
    const q = textFilter.value.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (statusFilter.value && item.status !== statusFilter.value) return false;
      if (tagFilter.value && !item.tags.includes(tagFilter.value)) return false;
      if (q && !item.title.toLowerCase().includes(q) && !item.notes.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!filtered.length) {
      list.innerHTML = `
        <section class="card empty-state">
          <h2>${items.length ? 'Nothing matches those filters.' : 'No projects yet.'}</h2>
          <p class="muted">${
            items.length
              ? 'Try clearing the filters above to see everything.'
              : 'When you add something new, pick "Project" as the kind \u2014 or open a Raw List item and click "File as Project".'
          }</p>
        </section>
      `;
      return;
    }
    filtered.forEach((item) => list.appendChild(createItemCard({ item, onChange })));
  };
  statusFilter.addEventListener('change', paint);
  tagFilter.addEventListener('change', paint);
  textFilter.addEventListener('input', paint);
  paint();
  return root;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
