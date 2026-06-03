/** Anything with optional 1\u201310 self-ratings — Items and board cards. */
export type ScoredFinish = { importanceScore?: number; difficultyScore?: number };

function clampScore(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  if (raw < 1) return 0;
  if (raw > 10) return 10;
  return Math.round(raw);
}

// Points earned for finishing one item.
// Rule: importance (1-10) and difficulty (1-10) both contribute, so a task
// rated importance 8 / difficulty 6 earns 14 points. Unrated fields count as
// 0 rather than a hidden default so users who leave them blank don't get
// penalised with an invisible score. If *nothing* is rated we still grant 1
// point as a small reward for finishing anything at all.
export function pointsForFinish(scored: ScoredFinish): number {
  const importance = clampScore(scored.importanceScore);
  const difficulty = clampScore(scored.difficultyScore);
  const sum = importance + difficulty;
  return sum > 0 ? sum : 1;
}

// Total points for a set of completed items. We use reduce with the same
// rule so the Matrix celebration and the stats view never drift.
export function totalPoints(items: Array<ScoredFinish>): number {
  return items.reduce((sum, it) => sum + pointsForFinish(it), 0);
}
