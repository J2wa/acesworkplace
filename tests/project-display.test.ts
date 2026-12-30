import test from 'node:test';
import assert from 'node:assert/strict';
import { computeProjectProgress } from '../lib/project-display';

test('computeProjectProgress computes hour target progress for VIDEO_HOUR, WORKING_HOUR, and default basis', () => {
  const video = computeProjectProgress({
    pay_basis: 'VIDEO_HOUR',
    hourly_target: 100,
    hours: 47,
    approved: 25,
    pending: 0,
  });
  assert.equal(video.label, '47 / 100 hrs');
  assert.equal(video.shortPct, '47%');
  assert.equal(video.percent, 47);
  assert.equal(video.barValue, 47);
  assert.equal(video.barMax, 100);

  const working = computeProjectProgress({
    pay_basis: 'WORKING_HOUR',
    hourly_target: 80,
    hours: 100,
  });
  assert.equal(working.label, '100 / 80 hrs');
  assert.equal(working.shortPct, '100%');
  assert.equal(working.percent, 100);

  const unsetBasis = computeProjectProgress({
    hourly_target: 20,
    hours: 5.5,
  });
  assert.equal(unsetBasis.label, '5.5 / 20 hrs');
  assert.equal(unsetBasis.shortPct, '28%');
  assert.equal(unsetBasis.percent, 28);
});

test('computeProjectProgress ignores hourly_target for TASK basis and never duplicates pending QA counts', () => {
  const taskWithStaleHourTarget = computeProjectProgress({
    pay_basis: 'TASK',
    hourly_target: 50,
    hours: 12,
    approved: 41,
    pending: 94,
    returned: 0,
    submitted_total: 135,
  });
  assert.equal(taskWithStaleHourTarget.label, '135 tasks logged');
  assert.equal(taskWithStaleHourTarget.shortPct, 'No target set');
  assert.equal(taskWithStaleHourTarget.percent, null);

  const singleTask = computeProjectProgress({
    pay_basis: 'TASK',
    approved: 0,
    pending: 1,
    submitted_total: 1,
  });
  assert.equal(singleTask.label, '1 task logged');
  assert.equal(singleTask.shortPct, 'No target set');
});

test('computeProjectProgress shows logged hours before submitted tasks for hourly projects without a target', () => {
  const hourlyNoTarget = computeProjectProgress({
    pay_basis: 'WORKING_HOUR',
    hourly_target: 0,
    hours: 12.25,
    approved: 8,
    pending: 2,
    submitted_total: 10,
  });
  assert.equal(hourlyNoTarget.label, '12.3 hrs logged');
  assert.equal(hourlyNoTarget.shortPct, 'No target set');
  assert.equal(hourlyNoTarget.percent, null);
});
