export const roles = ['Contributor', 'QA', 'Lead', 'Manager'] as const;
export const statuses = [
  'Draft',
  'Onboarding',
  'Training',
  'Active',
  'Paused',
  'On Hold',
  'Under Review',
  'Completed',
  'Archived',
] as const;
export const modules = ['announcements', 'resources', 'tasks', 'team', 'quality', 'reports'];
export const widgets = ['My workspace', 'Announcements', 'Projects', 'Calendar', 'Company', 'Resources'];
export const kinds = [
  'Announcement',
  'Guideline',
  'Training material',
  'FAQ',
  'Sample',
  'Policy',
  'Handbook',
  'Video',
  'Resource',
  'Meeting',
  'Training',
  'Event',
  'Holiday',
] as const;
export const stages = [
  'Backlog',
  'Assigned',
  'In Progress',
  'Submitted',
  'QA Review',
  'Revision Required',
  'Approved',
  'Completed',
];
export const topics = [
  'Project',
  'Announcements',
  'Resources',
  'Tasks',
  'Hours',
  'Payroll',
  'QA',
  'Deadlines',
  'Contracts',
  'Account',
];
export const starter = [
  [
    'Speech Collection',
    'Recording ID, language, consent',
    'Clipping, intelligibility, background noise',
  ],
  ['Audio Quality Evaluation', 'Clip ID, rating, comment', 'Distortion, dropouts, unnatural pauses'],
  ['MOS and CMOS Evaluation', 'Pair ID, MOS, CMOS', 'Scale consistency, reference alignment'],
  ['Music Annotation', 'Track ID, segment, genre', 'Timing, instrument and vocal labels'],
  ['Video Annotation', 'Video ID, frames, label', 'Track continuity and occlusion'],
  ['Image Annotation', 'Image ID, class, bounds', 'Class accuracy and boundary precision'],
  ['Egocentric Data Collection', 'Session, activity, duration', 'Consent, camera position and framing'],
  ['Transcription', 'Audio ID, timestamp, transcript', 'Omissions, punctuation and speaker turns'],
  [
    'LLM Evaluation and RLHF',
    'Prompt ID, preference, rationale',
    'Factuality, safety and ranking consistency',
  ],
  ['Translation and Localization', 'Source, target, locale', 'Accuracy, fluency and terminology'],
  ['General Administrative Projects', 'Reference, deliverable, notes', 'Completeness and accuracy'],
].map(([name, fields, quality]) => ({
  name,
  config: {
    category: name,
    fields,
    quality,
    guidelines: 'Check each submission for ' + quality.toLowerCase() + '.',
    workflow: stages.join(' → '),
    metrics: 'Submitted, approved, revisions, hours',
    daily: 0,
    weekly: 0,
    threshold: 95,
    sample: 10,
  },
}));
export const headings = [
  'Full Name',
  'Email Address',
  'Employee ID',
  'Department',
  'Project',
  'Project Role',
  'Team Lead',
  'Employment Type',
  'Start Date',
  'Account Status',
];
export const workHeadings = ['Account Name', 'Employee ID', 'Sheets Tab', 'Account Status'];
export const isEvent = (kind: string) => ['Meeting', 'Training', 'Event', 'Holiday'].includes(kind);
export function fieldNames(specification: string | null | undefined): string[] {
  return Array.from(
    new Set(
      (specification || '')
        .split(/[,\n]/)
        .map((v) => v.trim())
        .filter((v) => v && v.length <= 100),
    ),
  ).slice(0, 15);
}
