import type {Row} from './workspace-row';
import type {Client} from '@libsql/client';

// Additive bootstrap for installations that predate migration 0034.
export const EMPLOYEE_RATE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS work_employee_rates (
  kind TEXT NOT NULL CHECK(kind IN ('task','time')),
  work_id TEXT NOT NULL,
  rate_cents INTEGER NOT NULL CHECK(rate_cents BETWEEN 0 AND 10000000),
  PRIMARY KEY(kind,work_id)
);`,
  `CREATE TRIGGER IF NOT EXISTS inherit_employee_rate AFTER INSERT ON time_entries WHEN NEW.task_id IS NOT NULL BEGIN
  INSERT INTO work_employee_rates(kind,work_id,rate_cents)
    SELECT 'time',NEW.id,rate_cents FROM work_employee_rates WHERE kind='task' AND work_id=NEW.task_id;
END;`,
  `CREATE TRIGGER IF NOT EXISTS relink_employee_rate AFTER UPDATE OF project_id,task_id ON time_entries
WHEN NEW.project_id IS NOT OLD.project_id OR NEW.task_id IS NOT OLD.task_id BEGIN
  DELETE FROM work_employee_rates WHERE kind='time' AND work_id=NEW.id;
  INSERT INTO work_employee_rates(kind,work_id,rate_cents)
    SELECT 'time',NEW.id,rate_cents FROM work_employee_rates WHERE kind='task' AND work_id=NEW.task_id;
END;`,
  `CREATE TRIGGER IF NOT EXISTS clear_task_employee_rate AFTER DELETE ON task_entries BEGIN
  DELETE FROM work_employee_rates WHERE kind='task' AND work_id=OLD.id;
END;`,
  `CREATE TRIGGER IF NOT EXISTS clear_time_employee_rate AFTER DELETE ON time_entries BEGIN
  DELETE FROM work_employee_rates WHERE kind='time' AND work_id=OLD.id;
END;`,
];
let ready:Promise<unknown>|undefined;
export function ensureEmployeeRates(client:Client) {
  return ready ??= client.batch(EMPLOYEE_RATE_SCHEMA,'write').catch(error=>{ready=undefined;throw error;});
}

export function employeeRateField(kind:'task'|'time') {
  return `(SELECT rate_cents FROM work_employee_rates WHERE kind='${kind}' AND work_id=t.id) AS adjusted_rate_cents`;
}

// Approval signatures must always use the original time rows. Apply pay adjustments
// only after evaluating the review, so prior approvals and stale reviews stay intact.
export function withEmployeeRate(row:Row):Row {
  const {adjusted_rate_cents,...original}=row;
  return {...original,rate_cents:adjusted_rate_cents??row.rate_cents};
}
