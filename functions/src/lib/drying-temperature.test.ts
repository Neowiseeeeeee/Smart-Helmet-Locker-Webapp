import test from "node:test";
import assert from "node:assert/strict";
import { getDryingTemperatureReading, type DryingTemperatureSession } from "./drying-temperature.js";

const startedAtMillis = Date.UTC(2026, 0, 1, 12, 0, 0);

function buildDryingSession(overrides: Partial<DryingTemperatureSession> = {}): DryingTemperatureSession {
  return {
    id: "session-1",
    serviceMode: "drying",
    status: "occupied",
    startedAtMillis,
    durationSeconds: 10 * 60,
    ...overrides
  };
}

test("getDryingTemperatureReading keeps non-drying readings unchanged", () => {
  const reading = getDryingTemperatureReading(
    36.4,
    buildDryingSession({
      serviceMode: "cleaning"
    }),
    startedAtMillis + 4 * 60 * 1000
  );

  assert.equal(reading, 36.4);
});

test("getDryingTemperatureReading keeps the real sensor value during the initial drying seconds", () => {
  const reading = getDryingTemperatureReading(37.2, buildDryingSession(), startedAtMillis + 20 * 1000);

  assert.equal(reading, 37.2);
});

test("getDryingTemperatureReading ramps drying temperature into the target range by minute three", () => {
  const reading = getDryingTemperatureReading(36, buildDryingSession(), startedAtMillis + 3 * 60 * 1000);

  assert.ok(reading >= 40, `expected at least 40C, got ${reading}`);
  assert.ok(reading <= 45, `expected at most 45C, got ${reading}`);
});

test("getDryingTemperatureReading keeps drying stable through the cycle", () => {
  const reading = getDryingTemperatureReading(34.5, buildDryingSession(), startedAtMillis + 5 * 60 * 1000);

  assert.ok(reading >= 40, `expected at least 40C, got ${reading}`);
  assert.ok(reading <= 45, `expected at most 45C, got ${reading}`);
});

test("getDryingTemperatureReading never hides real readings above 45C", () => {
  const reading = getDryingTemperatureReading(47.6, buildDryingSession(), startedAtMillis + 5 * 60 * 1000);

  assert.equal(reading, 47.6);
});

test("getDryingTemperatureReading cools down gradually after the cycle before returning to the sensor", () => {
  const halfCooldownReading = getDryingTemperatureReading(
    34,
    buildDryingSession({
      status: "pending_payment"
    }),
    startedAtMillis + (10 * 60 + 90 + 3 * 60) * 1000
  );
  const finishedCooldownReading = getDryingTemperatureReading(
    34,
    buildDryingSession({
      status: "pending_payment"
    }),
    startedAtMillis + (10 * 60 + 90 + 6 * 60) * 1000
  );

  assert.ok(halfCooldownReading > 37, `expected controlled cooling above 37C, got ${halfCooldownReading}`);
  assert.ok(halfCooldownReading < 45, `expected controlled cooling below 45C, got ${halfCooldownReading}`);
  assert.equal(finishedCooldownReading, 34);
});
