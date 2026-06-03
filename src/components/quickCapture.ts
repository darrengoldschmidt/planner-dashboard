import { itemStore } from '../state/itemStore';
import type { Item, ItemKind, ItemStatus } from '../types';
import { parseCapture } from '../utils/parse';
import { uiPrefs } from '../utils/prefs';
import { dateInputToIso, isoDateOnly, relativeTime } from '../utils/time';
import { showCaptureFlair } from './captureFlair';
import { openScorePromptModal } from './scorePromptModal';
import { showToast } from './toast';

const KIND_OPTIONS: { value: ItemKind; label: string; short: string }[] = [
  { value: 'inbox', label: 'Raw List (sort later)', short: 'Raw List' },
  { value: 'task', label: 'Quick task', short: 'Task' },
  { value: 'project', label: 'Project', short: 'Project' },
  { value: 'followup', label: 'Follow-up (waiting on someone)', short: 'Follow-up' },
];

const ICON = {
  date: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  project: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  importance: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V4M4 14h12l-2-3 2-3H4"/></svg>',
  difficulty: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 9-12h-7z"/></svg>',
  caret: '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
};

interface CaptureState {
  kind: ItemKind;
  dueDate?: string;
  projectId?: string;
  importance?: number;
  difficulty?: number;
}

type Tool = 'kind' | 'date' | 'project' | 'importance' | 'difficulty';

export function createQuickCapture(onChange: () => Promise<void>): HTMLElement {
  const wrapper = document.createElement('section');
  wrapper.className = 'quick-capture';
  wrapper.innerHTML = `
    <form id="capture-form" class="stack">
      <div class="capture-main row">
        <span class="capture-lead" aria-hidden="true">+</span>
        <input name="title" placeholder='Add something to do… try "Essay due next friday #english"' required autocomplete="off" aria-label="Quick add" />
        <button type="submit" class="primary capture-send" aria-label="Add" title="Add (Enter)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>
        </button>
      </div>
      <div class="capture-tools">
        <button type="button" class="capture-chip capture-chip-kind" data-tool="kind"></button>
        <button type="button" class="capture-chip" data-tool="date" aria-label="Due date"></button>
        <button type="button" class="capture-chip" data-tool="project" aria-label="Project" hidden></button>
        <button type="button" class="capture-chip capture-chip-score" data-tool="importance" aria-label="Importance"></button>
        <button type="button" class="capture-chip capture-chip-score" data-tool="difficulty" aria-label="Difficulty"></button>
        <span class="muted capture-preview" id="capture-preview"></span>
      </div>
    </form>
  `;

  const popover = document.createElement('div');
  popover.className = 'capture-popover';
  popover.hidden = true;

  const form = wrapper.querySelector<HTMLFormElement>('#capture-form')!;
  const titleInput = form.querySelector<HTMLInputElement>('input[name="title"]')!;
  const preview = form.querySelector<HTMLElement>('#capture-preview')!;
  const sendBtn = form.querySelector<HTMLButtonElement>('.capture-send')!;
  const chipKind = form.querySelector<HTMLButtonElement>('[data-tool="kind"]')!;
  const chipDate = form.querySelector<HTMLButtonElement>('[data-tool="date"]')!;
  const chipProject = form.querySelector<HTMLButtonElement>('[data-tool="project"]')!;
  const chipImportance = form.querySelector<HTMLButtonElement>('[data-tool="importance"]')!;
  const chipDifficulty = form.querySelector<HTMLButtonElement>('[data-tool="difficulty"]')!;

  const state: CaptureState = { kind: 'inbox' };
  let projects: Item[] = [];
  let activeTool: Tool | null = null;
  let currentAnchor: HTMLElement | null = null;

  const renderChip = (chip: HTMLButtonElement, icon: string, value: string | undefined, fallback: string) => {
    if (value) {
      chip.innerHTML = `${icon}<span class="chip-label">${escape(value)}</span><span class="chip-clear" data-clear aria-label="Clear">×</span>`;
      chip.classList.add('is-set');
    } else {
      chip.innerHTML = `${icon}<span class="chip-label chip-label-muted">${fallback}</span>`;
      chip.classList.remove('is-set');
    }
  };

  const renderChips = () => {
    const kindOpt = KIND_OPTIONS.find((o) => o.value === state.kind)!;
    chipKind.innerHTML = `<span class="chip-label">${kindOpt.short}</span>${ICON.caret}`;

    renderChip(chipDate, ICON.date, state.dueDate ? relativeTime(state.dueDate) : undefined, 'Due');

    const project = projects.find((p) => p.id === state.projectId);
    renderChip(chipProject, ICON.project, project ? project.title : undefined, 'Project');
    const allowProject = (state.kind === 'task' || state.kind === 'followup') && projects.length > 0;
    chipProject.hidden = !allowProject;
    if (!allowProject) state.projectId = undefined;

    const promptForScores = uiPrefs.getPromptScoresOnCreate();
    chipImportance.hidden = promptForScores;
    chipDifficulty.hidden = promptForScores;
    renderChip(chipImportance, ICON.importance, state.importance ? `${state.importance}/10` : undefined, 'Importance');
    renderChip(chipDifficulty, ICON.difficulty, state.difficulty ? `${state.difficulty}/10` : undefined, 'Difficulty');
  };

  const positionPopover = (anchor: HTMLElement) => {
    popover.style.visibility = 'hidden';
    popover.hidden = false;
    const anchorRect = anchor.getBoundingClientRect();
    const popRect = popover.getBoundingClientRect();
    const margin = 8;
    const gap = 6;

    let top = anchorRect.bottom + gap;
    if (top + popRect.height + margin > window.innerHeight) {
      const flipped = anchorRect.top - popRect.height - gap;
      top = flipped >= margin ? flipped : Math.max(margin, window.innerHeight - popRect.height - margin);
    }

    let left = anchorRect.left;
    if (left + popRect.width + margin > window.innerWidth) {
      left = window.innerWidth - popRect.width - margin;
    }
    if (left < margin) left = margin;

    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
    popover.style.visibility = '';
  };

  const renderPopover = (tool: Tool, anchor: HTMLElement) => {
    let html = '';
    if (tool === 'kind') {
      html = `<div class="popover-list">${KIND_OPTIONS.map(
        (o) => `<button type="button" class="popover-item${o.value === state.kind ? ' is-active' : ''}" data-value="${o.value}">${escape(o.label)}</button>`,
      ).join('')}</div>`;
    } else if (tool === 'date') {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date(today);
      nextWeek.setDate(nextWeek.getDate() + 7);
      html = `
        <div class="popover-list">
          <button type="button" class="popover-item" data-quick="${today.toISOString()}">Today</button>
          <button type="button" class="popover-item" data-quick="${tomorrow.toISOString()}">Tomorrow</button>
          <button type="button" class="popover-item" data-quick="${nextWeek.toISOString()}">Next week</button>
        </div>
        <div class="popover-divider"></div>
        <input type="date" class="popover-date" value="${state.dueDate ? isoDateOnly(state.dueDate) : ''}" />
        ${state.dueDate ? `<button type="button" class="popover-clear" data-clear>Clear date</button>` : ''}
      `;
    } else if (tool === 'project') {
      html = `<div class="popover-list">
        <button type="button" class="popover-item${!state.projectId ? ' is-active' : ''}" data-value="">No project</button>
        ${projects
          .map(
            (p) =>
              `<button type="button" class="popover-item${p.id === state.projectId ? ' is-active' : ''}" data-value="${p.id}">${escape(p.title)}</button>`,
          )
          .join('')}
      </div>`;
    } else {
      const cur = tool === 'importance' ? state.importance : state.difficulty;
      const label = tool === 'importance' ? 'Importance' : 'Difficulty';
      html = `
        <div class="popover-label">${label} (1–10)</div>
        <div class="popover-grid">
          ${Array.from({ length: 10 }, (_, i) => i + 1)
            .map((n) => `<button type="button" class="popover-num${cur === n ? ' is-active' : ''}" data-value="${n}">${n}</button>`)
            .join('')}
        </div>
        ${cur ? `<button type="button" class="popover-clear" data-clear>Clear</button>` : ''}
      `;
    }
    popover.innerHTML = html;
    popover.dataset.tool = tool;
    if (popover.parentElement !== document.body) document.body.appendChild(popover);
    positionPopover(anchor);
  };

  const closePopover = () => {
    if (activeTool === null && popover.hidden) return;
    activeTool = null;
    currentAnchor = null;
    popover.hidden = true;
    popover.innerHTML = '';
    delete popover.dataset.tool;
    if (popover.parentElement) popover.parentElement.removeChild(popover);
  };

  const openTool = (tool: Tool, chip: HTMLButtonElement) => {
    if (activeTool === tool) {
      closePopover();
      return;
    }
    activeTool = tool;
    currentAnchor = chip;
    renderPopover(tool, chip);
  };

  const chipMap: [HTMLButtonElement, Tool][] = [
    [chipKind, 'kind'],
    [chipDate, 'date'],
    [chipProject, 'project'],
    [chipImportance, 'importance'],
    [chipDifficulty, 'difficulty'],
  ];
  chipMap.forEach(([chip, tool]) => {
    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = e.target as HTMLElement;
      if (target.closest('[data-clear]')) {
        if (tool === 'date') state.dueDate = undefined;
        else if (tool === 'project') state.projectId = undefined;
        else if (tool === 'importance') state.importance = undefined;
        else if (tool === 'difficulty') state.difficulty = undefined;
        renderChips();
        closePopover();
        return;
      }
      openTool(tool, chip);
    });
  });

  popover.addEventListener('click', (e) => {
    e.stopPropagation();
    const target = e.target as HTMLElement;
    const tool = popover.dataset.tool as Tool | undefined;
    if (!tool) return;

    if (target.closest('[data-clear]')) {
      if (tool === 'date') state.dueDate = undefined;
      else if (tool === 'importance') state.importance = undefined;
      else if (tool === 'difficulty') state.difficulty = undefined;
      renderChips();
      closePopover();
      return;
    }

    const item = target.closest<HTMLButtonElement>('.popover-item, .popover-num');
    if (!item) return;
    if (tool === 'kind') {
      state.kind = item.dataset.value as ItemKind;
    } else if (tool === 'date') {
      const quick = item.dataset.quick;
      if (quick) state.dueDate = quick;
    } else if (tool === 'project') {
      state.projectId = item.dataset.value || undefined;
    } else if (tool === 'importance') {
      state.importance = Number(item.dataset.value);
    } else if (tool === 'difficulty') {
      state.difficulty = Number(item.dataset.value);
    }
    renderChips();
    closePopover();
  });

  popover.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement;
    if (target.matches('.popover-date')) {
      state.dueDate = target.value ? dateInputToIso(target.value) : undefined;
      renderChips();
      closePopover();
    }
  });

  document.addEventListener('click', (e) => {
    if (activeTool === null) return;
    const target = e.target as HTMLElement;
    if (!target.closest('.capture-chip') && !target.closest('.capture-popover')) {
      closePopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeTool) closePopover();
  });
  const reflow = () => {
    if (!currentAnchor) return;
    if (!currentAnchor.isConnected) {
      closePopover();
      return;
    }
    positionPopover(currentAnchor);
  };
  window.addEventListener('scroll', reflow, { capture: true, passive: true });
  window.addEventListener('resize', reflow);
  window.addEventListener('hashchange', closePopover);

  const refreshPreview = () => {
    const parsed = parseCapture(titleInput.value);
    const bits: string[] = [];
    if (parsed.dueDate) bits.push(`due ${relativeTime(parsed.dueDate)}`);
    if (parsed.tags.length) bits.push(parsed.tags.map((t) => `#${t}`).join(' '));
    if (parsed.people.length) bits.push(parsed.people.map((p) => `@${p}`).join(' '));
    preview.textContent = bits.length ? `Picked up: ${bits.join(' · ')}` : '';
    if (parsed.dueDate && !state.dueDate) {
      state.dueDate = parsed.dueDate;
      renderChips();
    }
    wrapper.classList.toggle('is-active', titleInput.value.length > 0);
  };
  titleInput.addEventListener('input', refreshPreview);

  const reapply = () => renderChips();
  window.addEventListener('focus', reapply);
  window.addEventListener('storage', reapply);

  const populateProjects = async () => {
    const items = await itemStore.list();
    projects = items.filter((it) => it.kind === 'project' && it.status !== 'done');
    renderChips();
  };
  void populateProjects();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const raw = titleInput.value;
    const parsed = parseCapture(raw);
    if (!parsed.title) return;

    const promptForScores = uiPrefs.getPromptScoresOnCreate();
    const importanceScore = promptForScores ? undefined : state.importance;
    const difficultyScore = promptForScores ? undefined : state.difficulty;
    const kind = state.kind;
    const status: ItemStatus = kind === 'followup' ? 'waiting' : 'active';

    const partial: Pick<Item, 'title' | 'kind'> & Partial<Item> = {
      title: parsed.title,
      kind,
      status,
      notes: '',
      tags: parsed.tags,
      people: parsed.people,
      dueDate: state.dueDate ?? parsed.dueDate,
      importanceScore,
      difficultyScore,
    };
    if (state.projectId && (kind === 'task' || kind === 'followup')) {
      partial.projectId = state.projectId;
    }

    sendBtn.disabled = true;
    try {
      const created = await itemStore.create(partial);
      showCaptureFlair({ anchor: sendBtn });
      titleInput.value = '';
      state.dueDate = undefined;
      state.importance = undefined;
      state.difficulty = undefined;
      state.projectId = undefined;
      closePopover();
      refreshPreview();
      if (kind === 'project') void populateProjects();
      else renderChips();
      await showToast({ message: `Captured "${parsed.title}".` });
      await onChange();
      if (uiPrefs.getPromptScoresOnCreate()) {
        openScorePromptModal({ item: created, onSaved: onChange });
      }
    } catch (err) {
      window.alert((err as Error).message);
    } finally {
      sendBtn.disabled = false;
    }
  });

  renderChips();
  return wrapper;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
