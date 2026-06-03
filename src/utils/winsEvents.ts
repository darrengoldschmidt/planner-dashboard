import type { BoardCard, Item } from '../types';
import { pointsForFinish } from './points';

// The Wins tab tracks four kinds of reward-worthy moments:
//   - create-task: the moment a task lands (planner Item) or board card is created.
//   - breakdown:   drafting a planner step or board checklist line (non-empty text).
//   - finish-step: marking a planner step or checklist line complete.
//   - finish-task: finishing a planner item (done) or archiving a standalone board card.
//
// Planner items and standalone board cards (no linkedItemId) both feed the ledger.
// Cards linked to a planner item do not duplicate points — the Item is canonical.
//
// Chart views use mergeWinEvents(); collectEvents() is Items-only for call sites
// that only have Items.
export type WinCategory = 'capture' | 'breakdown' | 'finish';
export type WinEventKind =
  | 'create-task'
  | 'breakdown'
  | 'finish-step'
  | 'finish-task';

export const TASK_CAPTURE_POINTS = 1;
export const STEP_BREAKDOWN_POINTS = 1;
export const STEP_FINISH_POINTS = 1;

type WinEventBase = {
  id: string;
  kind: WinEventKind;
  category: WinCategory;
  timestamp: string;
  points: number;
  itemId: string;
  itemTitle: string;
  stepId?: string;
  stepText?: string;
};

export type WinEventItem = WinEventBase & {
  eventSource?: 'item';
  item: Item;
};

export type WinEventBoard = WinEventBase & {
  eventSource: 'board';
  boardCard: BoardCard;
};

export type WinEvent = WinEventItem | WinEventBoard;

export function isBoardWin(ev: WinEvent): ev is WinEventBoard {
  return ev.eventSource === 'board';
}

export function collectEvents(items: Item[]): WinEventItem[] {
  const events: WinEventItem[] = [];
  for (const item of items) {
    if (item.createdAt) {
      events.push({
        id: `cap:${item.id}`,
        kind: 'create-task',
        category: 'capture',
        timestamp: item.createdAt,
        points: TASK_CAPTURE_POINTS,
        itemId: item.id,
        itemTitle: item.title,
        item,
      });
    }
    if (item.status === 'done' && item.completedAt) {
      events.push({
        id: `task:${item.id}`,
        kind: 'finish-task',
        category: 'finish',
        timestamp: item.completedAt,
        points: pointsForFinish(item),
        itemId: item.id,
        itemTitle: item.title,
        item,
      });
    }
    if (item.steps && item.steps.length > 0) {
      for (const step of item.steps) {
        const hasText = step.text.trim().length > 0;
        if (hasText && step.createdAt) {
          events.push({
            id: `bd:${item.id}:${step.id}`,
            kind: 'breakdown',
            category: 'breakdown',
            timestamp: step.createdAt,
            points: STEP_BREAKDOWN_POINTS,
            itemId: item.id,
            itemTitle: item.title,
            stepId: step.id,
            stepText: step.text,
            item,
          });
        }
        if (step.done && step.completedAt) {
          events.push({
            id: `sf:${item.id}:${step.id}`,
            kind: 'finish-step',
            category: 'finish',
            timestamp: step.completedAt,
            points: STEP_FINISH_POINTS,
            itemId: item.id,
            itemTitle: item.title,
            stepId: step.id,
            stepText: step.text,
            item,
          });
        }
      }
    }
  }
  events.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  return events;
}

/**
 * Wins from board cards that are not linked to a planner item. Checklist lines
 * mirror Item.steps for breakdown / finish-step semantics.
 */
export function collectBoardCardEvents(cards: BoardCard[]): WinEventBoard[] {
  const events: WinEventBoard[] = [];
  for (const card of cards) {
    if (card.linkedItemId) continue;

    if (card.createdAt) {
      events.push({
        eventSource: 'board',
        id: `bcap:${card.id}`,
        kind: 'create-task',
        category: 'capture',
        timestamp: card.createdAt,
        points: TASK_CAPTURE_POINTS,
        itemId: card.id,
        itemTitle: card.title,
        boardCard: card,
      });
    }

    if (card.completedAt) {
      events.push({
        eventSource: 'board',
        id: `bft:${card.id}`,
        kind: 'finish-task',
        category: 'finish',
        timestamp: card.completedAt,
        points: pointsForFinish(card),
        itemId: card.id,
        itemTitle: card.title,
        boardCard: card,
      });
    }

    for (const cl of card.checklist ?? []) {
      const hasText = cl.text.trim().length > 0;
      if (hasText && cl.createdAt) {
        events.push({
          eventSource: 'board',
          id: `bbd:${card.id}:${cl.id}`,
          kind: 'breakdown',
          category: 'breakdown',
          timestamp: cl.createdAt,
          points: STEP_BREAKDOWN_POINTS,
          itemId: card.id,
          itemTitle: card.title,
          stepId: cl.id,
          stepText: cl.text,
          boardCard: card,
        });
      }
      const finishTs = cl.completedAt;
      if (cl.done && finishTs) {
        events.push({
          eventSource: 'board',
          id: `bsf:${card.id}:${cl.id}`,
          kind: 'finish-step',
          category: 'finish',
          timestamp: finishTs,
          points: STEP_FINISH_POINTS,
          itemId: card.id,
          itemTitle: card.title,
          stepId: cl.id,
          stepText: cl.text,
          boardCard: card,
        });
      }
    }
  }
  events.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  return events;
}

export function mergeWinEvents(items: Item[], boardCards: BoardCard[]): WinEvent[] {
  const merged: WinEvent[] = [...collectEvents(items), ...collectBoardCardEvents(boardCards)];
  merged.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  return merged;
}

export function sumEventPoints(events: WinEvent[], category?: WinCategory): number {
  if (!category) return events.reduce((n, e) => n + e.points, 0);
  return events.reduce((n, e) => (e.category === category ? n + e.points : n), 0);
}

export function filterEventsSince(events: WinEvent[], since: Date): WinEvent[] {
  const ms = since.getTime();
  return events.filter((e) => new Date(e.timestamp).getTime() >= ms);
}

export function filterEventsByCategory(
  events: WinEvent[],
  category: WinCategory | 'total',
): WinEvent[] {
  if (category === 'total') return events;
  return events.filter((e) => e.category === category);
}
