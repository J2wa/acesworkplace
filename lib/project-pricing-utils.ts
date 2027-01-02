import type { Row } from '@/lib/workspace-row';

export type PricingScope = { mode: 'future' | 'unpaid' | 'from'; from?: string };
export type PricingChoice = {
  employee: PricingScope;
  client: PricingScope;
  preview?: { key: string; revision: string; summary: Row };
};

export const futureOnly: PricingChoice = { employee: { mode: 'future' }, client: { mode: 'future' } };
export const needsPreview = (choice: PricingChoice) =>
  choice.client.mode !== 'future' || choice.employee.mode !== 'future';

const cents = (value: unknown) => (value === '' || value == null ? null : Math.round(Number(value) * 100));

export function pricingRequest(form: Row, choice: PricingChoice) {
  return {
    id: form.id,
    basis: form.pay_basis,
    rate: cents(form.client_rate),
    scope: choice.client,
    employeeRate: choice.employee.mode === 'future' ? undefined : cents(form.rate),
    employeeScope: choice.employee,
  };
}

export function validPreview(form: Row, choice: PricingChoice) {
  return choice.preview?.key === JSON.stringify(pricingRequest(form, choice)) ? choice.preview : undefined;
}
