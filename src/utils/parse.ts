import * as chrono from 'chrono-node';

export type ParsedCapture = {
  title: string;
  dueDate?: string;
  tags: string[];
  people: string[];
};

export function parseCapture(raw: string): ParsedCapture {
  const trimmed = raw.trim();
  if (!trimmed) return { title: '', tags: [], people: [] };

  const tags: string[] = [];
  const people: string[] = [];
  let working = trimmed;

  working = working.replace(/(^|\s)#([a-z0-9_-]+)/gi, (_m, lead, tag) => {
    tags.push(tag);
    return lead;
  });
  working = working.replace(/(^|\s)@([a-z0-9_.-]+)/gi, (_m, lead, person) => {
    people.push(person);
    return lead;
  });

  const parsed = chrono.parse(working, new Date(), { forwardDate: true });
  let dueDate: string | undefined;
  if (parsed.length) {
    const first = parsed[0];
    const date = first.start.date();
    if (!Number.isNaN(date.getTime())) {
      dueDate = date.toISOString();
      working = (working.slice(0, first.index) + working.slice(first.index + first.text.length)).trim();
    }
  }

  return {
    title: working.replace(/\s+/g, ' ').trim(),
    dueDate,
    tags,
    people,
  };
}
