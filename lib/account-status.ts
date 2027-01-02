import type { Row } from '@/lib/workspace-row';

export type AccountInventoryStatus =
  | 'available'
  | 'assigned'
  | 'shared'
  | 'reserved'
  | 'rotation'
  | 'setup'
  | 'disabled'
  | 'deleted';

export function classifyAccountStatus(
  account: Row,
  assigneesCount: number,
): { key: AccountInventoryStatus; label: string; tone: string } {
  if (account.deleted_at) return { key: 'deleted', label: 'Deleted', tone: 'returned' };
  if (!account.active) return { key: 'disabled', label: 'Disabled', tone: 'inactive' };
  if (assigneesCount > 1) return { key: 'shared', label: `Shared (${assigneesCount})`, tone: 'pending' };
  if (assigneesCount === 1) return { key: 'assigned', label: 'Assigned', tone: 'paid' };
  if (Number(account.rotation_required) === 1) return { key: 'rotation', label: 'Rotation required', tone: 'returned' };
  if (Number(account.reserved) === 1) return { key: 'reserved', label: 'Reserved', tone: 'pending' };
  if (!Number(account.configured) && Number(account.dedicated) === 1) {
    return { key: 'setup', label: 'Setup required', tone: 'pending' };
  }
  return { key: 'available', label: 'Available', tone: 'active' };
}
