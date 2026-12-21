import { z } from 'zod';

const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(150);
const zone = text.refine((value) => {
  try {
    return (
      (value === 'UTC' || value.includes('/')) &&
      !!new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone
    );
  } catch {
    return false;
  }
});
export const need = z
  .object({
    role: text,
    language: text,
    skills: z.array(text).min(1).max(30),
    seats: z.number().int().positive().max(10000),
    hours: z.number().positive().max(100000),
    start: z.string().date(),
    end: z.string().date(),
    timeZone: zone,
    qualificationTest: text,
  })
  .strict()
  .refine((x) => x.start <= x.end);

export const needs = z
  .array(need)
  .max(50)
  .refine((list) => new Set(list.map((x) => x.role.toLowerCase())).size === list.length);
export const linkIds = z.object({ opportunityId: uuid, handoffId: uuid }).strict();
export const handoff = linkIds
  .extend({
    confirmed: z.literal(true),
    clientRef: uuid,
    name: text,
    deliverables: text.max(3000),
    acceptanceRules: text.max(3000),
    unit: text,
    volume: z.number().finite().positive().max(1e9),
    deadline: z.string().datetime(),
    timeZone: zone,
    managerId: uuid,
    staffing: needs.refine((list) => list.length > 0),
  })
  .strict();
export type Need = z.infer<typeof need>;
export type Handoff = z.infer<typeof handoff>;
export type Coverage = Need & {
  pending: number;
  signed: number;
  awaiting: number;
  ready: number;
  gap: number;
};

// Proposed owner calls. No capability can be inferred from a successful lookup of another record.
export interface OnboardingOwner {
  applicant(actorId: string, applicantId: string): Promise<{ personId: string } | null>;
  offer(actorId: string, offerId: string, projectId: string): Promise<'pending' | 'signed' | null>;
  activate(actorId: string, offerId: string, projectId: string): Promise<{ employeeId: string } | null>;
  membership(employeeId: string, projectId: string): Promise<boolean>;
  mailbox(employeeId: string, reviewId: string): Promise<boolean>;
  announcement(projectId: string, postId: string): Promise<{ family: string; revision: number } | null>;
  exit(employeeId: string, exitId: string): Promise<boolean>;
}
export const disconnected: OnboardingOwner = {
  applicant: async () => null,
  offer: async () => null,
  activate: async () => null,
  membership: async () => false,
  mailbox: async () => false,
  announcement: async () => null,
  exit: async () => false,
};
