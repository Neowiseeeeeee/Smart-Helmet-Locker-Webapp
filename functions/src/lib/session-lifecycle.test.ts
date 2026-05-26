import test from "node:test";
import assert from "node:assert/strict";
import { hasSkippableTimingAnchor, resolveSkipAnchor } from "./dev-tools.js";
import { normalizeSessionLifecycle, type SessionLifecycleSnapshot } from "./session-lifecycle.js";

function buildSession(overrides: Partial<SessionLifecycleSnapshot> = {}): SessionLifecycleSnapshot {
  const createdAtMillis = Date.UTC(2026, 0, 1, 0, 0, 0);
  return {
    service: "cleaning",
    serviceMode: "cleaning",
    status: "cleaning",
    amountDue: 15,
    amountPaid: 15,
    recurringChargeAmount: 15,
    startedAtMillis: createdAtMillis,
    readyAtMillis: null,
    createdAtMillis,
    paidAtMillis: createdAtMillis,
    resumeStatus: null,
    ...overrides
  };
}

test("normalizeSessionLifecycle migrates legacy running cleaning sessions into occupied before the timer expires", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;

  const result = normalizeSessionLifecycle(
    buildSession({
      startedAtMillis
    }),
    {
      durationSeconds,
      nowMillis: startedAtMillis + 2 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.changed, true);
  assert.equal(result.session.status, "occupied");
  assert.equal(result.session.readyAtMillis, null);
  assert.equal(result.session.resumeStatus, null);
  assert.equal(result.updates.status, "occupied");
});

test("normalizeSessionLifecycle turns completed cleaning into immediate storage-style overdue billing at the scheduled end time", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;
  const serviceEndsAtMillis = startedAtMillis + durationSeconds * 1000;

  const result = normalizeSessionLifecycle(
    buildSession({
      startedAtMillis
    }),
    {
      durationSeconds,
      nowMillis: serviceEndsAtMillis + 2 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.changed, true);
  assert.equal(result.session.status, "pending_payment");
  assert.equal(result.session.readyAtMillis, null);
  assert.equal(result.session.resumeStatus, "occupied");
  assert.equal(result.session.amountDue, 30);
  assert.equal(result.updates.status, "pending_payment");
  assert.equal(result.updates.readyAtMillis, undefined);
  assert.equal(result.updates.resumeStatus, "occupied");
  assert.equal(result.updates.amountDue, 30);
});

test("normalizeSessionLifecycle keeps increasing overdue cleaning retrieval charges without a grace period", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;
  const serviceEndsAtMillis = startedAtMillis + durationSeconds * 1000;

  const result = normalizeSessionLifecycle(
    buildSession({
      startedAtMillis
    }),
    {
      durationSeconds,
      nowMillis: serviceEndsAtMillis + 4 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.session.status, "pending_payment");
  assert.equal(result.session.resumeStatus, "occupied");
  assert.equal(result.session.amountDue, 30);
  assert.equal(result.updates.status, "pending_payment");
  assert.equal(result.updates.resumeStatus, "occupied");
});

test("normalizeSessionLifecycle adds another overdue cycle after each full cleaning interval", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;

  const result = normalizeSessionLifecycle(
    buildSession({
      status: "pending_payment",
      amountDue: 30,
      amountPaid: 15,
      startedAtMillis,
      readyAtMillis: null,
      resumeStatus: "occupied"
    }),
    {
      durationSeconds,
      nowMillis: startedAtMillis + 17 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.session.status, "pending_payment");
  assert.equal(result.session.resumeStatus, "occupied");
  assert.equal(result.session.amountDue, 45);
  assert.equal(result.updates.amountDue, 45);
});

test("normalizeSessionLifecycle caps overnight overdue charges at the default PHP 200 cap", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;

  const result = normalizeSessionLifecycle(
    buildSession({
      startedAtMillis
    }),
    {
      durationSeconds,
      nowMillis: startedAtMillis + 24 * 60 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.session.status, "pending_payment");
  assert.equal(result.session.amountDue, 215);
  assert.equal(result.updates.amountDue, 215);
});

test("normalizeSessionLifecycle uses an admin-configured overdue cap", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;

  const result = normalizeSessionLifecycle(
    buildSession({
      startedAtMillis
    }),
    {
      durationSeconds,
      nowMillis: startedAtMillis + 24 * 60 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60,
      overdueChargeCapPhp: 50
    }
  );

  assert.equal(result.session.amountDue, 65);
  assert.equal(result.updates.amountDue, 65);
});

test("normalizeSessionLifecycle supports a zero overdue cap", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;

  const result = normalizeSessionLifecycle(
    buildSession({
      startedAtMillis
    }),
    {
      durationSeconds,
      nowMillis: startedAtMillis + 24 * 60 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60,
      overdueChargeCapPhp: 0
    }
  );

  assert.equal(result.session.amountDue, 15);
  assert.equal(result.updates.amountDue, undefined);
});

test("normalizeSessionLifecycle reduces runaway overdue dues down to the configured cap", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;

  const result = normalizeSessionLifecycle(
    buildSession({
      status: "pending_payment",
      amountDue: 2000,
      amountPaid: 15,
      startedAtMillis,
      readyAtMillis: null,
      resumeStatus: "occupied"
    }),
    {
      durationSeconds,
      nowMillis: startedAtMillis + 24 * 60 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60,
      overdueChargeCapPhp: 200
    }
  );

  assert.equal(result.session.amountDue, 215);
  assert.equal(result.updates.amountDue, 215);
});

test("normalizeSessionLifecycle resumes overdue retrieval after payment catches up", () => {
  const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);
  const durationSeconds = 8 * 60;
  const serviceEndsAtMillis = startedAtMillis + durationSeconds * 1000;

  const result = normalizeSessionLifecycle(
    buildSession({
      status: "pending_payment",
      amountDue: 30,
      amountPaid: 30,
      startedAtMillis,
      readyAtMillis: null,
      resumeStatus: "occupied"
    }),
    {
      durationSeconds,
      nowMillis: serviceEndsAtMillis + 4 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.session.status, "occupied");
  assert.equal(result.session.resumeStatus, null);
  assert.equal(result.updates.status, "occupied");
  assert.equal(result.updates.resumeStatus, null);
});

test("skip anchor helpers treat anchorless sessions as noop candidates", () => {
  const session = {
    service: "cleaning" as const,
    serviceMode: "cleaning" as const,
    status: "awaiting_start" as const,
    startedAtMillis: null,
    readyAtMillis: null,
    resumeStatus: null
  };

  assert.deepEqual(resolveSkipAnchor(session), {
    anchor: null,
    effect: "service-reduced"
  });
  assert.equal(hasSkippableTimingAnchor(session), false);
});

test("normalizeSessionLifecycle backfills readyAt for anchorless cleaning retrieval sessions", () => {
  const createdAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);

  const result = normalizeSessionLifecycle(
    buildSession({
      status: "pending_payment",
      serviceMode: "drying",
      amountDue: 30,
      amountPaid: 15,
      startedAtMillis: null,
      readyAtMillis: null,
      createdAtMillis,
      paidAtMillis: createdAtMillis,
      resumeStatus: "ready"
    }),
    {
      durationSeconds: 8 * 60,
      nowMillis: createdAtMillis + 60 * 60 * 1000,
      retrievalGraceSeconds: 3 * 60
    }
  );

  assert.equal(result.session.status, "pending_payment");
  assert.equal(result.session.readyAtMillis, createdAtMillis);
  assert.equal(result.updates.readyAtMillis, createdAtMillis);
  assert.equal(result.changed, true);
});
