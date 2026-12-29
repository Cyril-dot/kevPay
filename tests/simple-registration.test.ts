/**
 * Simple registration (owner order, 2026-12-29): full name, email,
 * phone, password. Submission needs a name + accepted agreement —
 * no card, no business paperwork.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { submissionBlockers, missingRequirements } from '@kevpay/api';

function deps(app: { legal_name: string | null; contact_name: string | null }, terms: number) {
  return {
    sessions: {} as never,
    log: () => {},
    sql: async (strings: TemplateStringsArray) => {
      const text = strings.join("?");
      if (text.includes("FROM merchant_applications")) return [app];
      if (text.includes("FROM terms_acceptances")) return [{ n: terms }];
      throw new Error(`unexpected query: ${text}`);
    },
  } as never;
}

test("name + agreement submits — nothing else needed", async () => {
  const d = deps({ legal_name: "Ama Serwaa", contact_name: "Ama Serwaa" }, 3);
  assert.deepEqual(await submissionBlockers(d, "app-1"), []);
  assert.deepEqual(await missingRequirements(d, "app-1"), []);
});

test("contact name alone satisfies the name gate", async () => {
  const d = deps({ legal_name: null, contact_name: "Ama Serwaa" }, 3);
  assert.deepEqual(await submissionBlockers(d, "app-1"), []);
});

test("missing name and terms are the only blockers", async () => {
  const d = deps({ legal_name: null, contact_name: null }, 0);
  const missing = await submissionBlockers(d, "app-1");
  assert.deepEqual(missing.map((m) => m.field), ["full_name", "terms"]);
  assert.ok(missing.every((m) => m.blocking));
});
