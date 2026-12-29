/**
 * Settlements page — order and copy (2026-11-27).
 *
 * The owner pasted the dashboard Settlements page: the "Move to
 * payout account" section sat BELOW "Send to MoMo", so the step the
 * payout depends on was buried — and the Send copy still described
 * the deleted manual path ("your request goes to the admin, who
 * pays you and marks it paid"). The page now leads with the move
 * (fund first, then send) and the Send copy states the manual-park
 * model (amount reserved and queued for payment — One Wallet
 * cannot disburse to merchants). These are source-level checks:
 * the page is a client component with no DOM harness in this suite.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../apps/web/src/app/dashboard/settlements/page.tsx', import.meta.url),
  'utf8',
);

test('the move section renders above the send section', () => {
  const moveAt = source.indexOf('Move to payout account');
  const sendAt = source.indexOf('Send to MoMo');
  assert.ok(moveAt > -1, 'the move section exists');
  assert.ok(sendAt > -1, 'the send section exists');
  assert.ok(moveAt < sendAt, 'move comes first — the payout depends on it');
});

test('no stale manual-path copy remains on the page', () => {
  assert.ok(!source.includes('goes to the admin'), 'no "goes to the admin" copy');
  assert.ok(!source.includes('marks it paid'), 'no "marks it paid" copy');
  assert.ok(!source.includes('who pays you'), 'no "who pays you" copy');
});

test('the send copy states the manual-park model — reserved and queued, no approval lock', () => {
  assert.ok(source.includes('reserved and queued for payment'), 'the send copy says the amount is reserved and queued');
  assert.ok(!source.includes('waits for admin approval'), 'no approval-lock copy on the send panel');
  assert.ok(!source.includes('Request sent to the admin'), 'no "sent to the admin" toast remains');
});

test('the account name is optional on the send form', () => {
  assert.ok(source.includes('Account name (optional)'), 'the field is labelled optional');
  assert.ok(!source.includes('Enter the account name on the MoMo wallet'), 'no client-side name requirement');
});
