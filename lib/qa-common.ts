export const actions = [
  'Acknowledge receipt',
  'Complete corrections',
  'Review guidelines',
  'Schedule coaching',
] as const;
export const results = ['Feedback', 'Passed', 'Rework', 'Pending'] as const;
export type Batch = {
  id: string;
  label: string;
  reviewed: number | null;
  mistakes: number | null;
  replay: number | null;
};
export type Details = {
  batches: Batch[];
  feedback: string;
  result: (typeof results)[number];
  actions: string[];
  deadline: string;
  notify: boolean;
  email: boolean;
  attach: boolean;
};
export type Candidate = {
  id: string;
  label: string;
  recipient: string;
  name: string;
  account: string;
  date: string;
};
export type Report = {
  id: string;
  recipient: string;
  name: string;
  sender: string;
  reviewer: string;
  filename: string;
  details: Details;
  revision: number;
  previous: string | null;
  sent: number | null;
  updated: number;
  viewed: number | null;
  acknowledged: number | null;
  corrected: number | null;
  mail: string;
  superseded: number | null;
  events: { type: string; by: string; at: number; text: string }[];
};
export type Board = { enabled: boolean; send: boolean; tasks: Candidate[]; reports: Report[] };
export function score(items: Batch[]) {
  let total = 0,
    errors = 0;
  for (const b of items)
    if (b.reviewed && b.mistakes !== null) {
      total += b.reviewed;
      errors += b.mistakes;
    }
  return total ? (((total - errors) * 100) / total).toFixed(2) + '%' : '—';
}
export function suggest(filename: string, tasks: Candidate[]) {
  const stem = filename.replace(/\.pdf$/i, '').toLowerCase();
  const hits = tasks.filter((t) => {
    const key = t.label.trim().toLowerCase();
    return (
      key &&
      new RegExp(
        '(?:^|[^a-z0-9])' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])',
      ).test(stem)
    );
  });
  if (
    new Set(hits.map((t) => t.recipient)).size !== 1 ||
    new Set(hits.map((t) => t.label.toLowerCase())).size !== hits.length
  )
    return [];
  return hits;
}
