import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';

const { EmployeeOnboarding } = await tsImport('../components/profile-contracts.tsx', import.meta.url);

function render(password, signature, pending = false) {
  return renderToStaticMarkup(createElement(EmployeeOnboarding, {
    user: { id: 'example', name: 'Example Employee', role: 'EMPLOYEE', email: 'employee@example.test' },
    requirements: {
      requires_password_change: password,
      requires_contract_signature: signature,
      recruitment_pending: pending,
    },
    onReload: async () => {},
    onSignOut: async () => {},
    signOutError: '',
  }));
}

test('password is the only active form when a change is required', () => {
  const html = render(true, true);
  assert.match(html, /Save password &amp; continue/);
  assert.doesNotMatch(html, /Loading your agreement|type="checkbox"|signature-method/);
});

test('personal password skips setup and does not expose signing before review', () => {
  const html = render(false, true);
  assert.match(html, /Step 2 of 3/);
  assert.match(html, /Loading your agreement/);
  assert.doesNotMatch(html, /type="password"|type="checkbox"|signature-method|Prepare contract/);
});

test('already signed employees never get the signing form, even when activation is pending', () => {
  for (const pending of [true, false]) {
    const html = render(false, false, pending);
    assert.match(html, pending ? /Check activation status/ : /Go to my workspace/);
    assert.doesNotMatch(html, /Loading your agreement|type="password"|type="checkbox"|signature-method/);
    if (pending) assert.doesNotMatch(html, /Go to my workspace/);
  }
});
