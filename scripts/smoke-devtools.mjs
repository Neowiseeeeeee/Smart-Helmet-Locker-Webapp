const BASE_URL = process.argv[2] || "https://helmerry-e57b1.web.app";

async function request(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, options);
  const raw = await response.text();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = raw;
  }

  return {
    status: response.status,
    payload,
  };
}

function addFailure(failures, message) {
  failures.push(message);
}

function ensure(condition, failures, message) {
  if (!condition) {
    addFailure(failures, message);
  }
}

function hasToolId(payload, id) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.tools)) {
    return false;
  }

  return payload.tools.some((tool) => tool && typeof tool === "object" && tool.id === id);
}

function hasValidCurrentTarget(payload) {
  if (!payload || typeof payload !== "object" || !("currentTarget" in payload)) {
    return false;
  }

  if (payload.currentTarget === null) {
    return true;
  }

  return (
    (payload.currentTarget.service === "cleaning" || payload.currentTarget.service === "storing") &&
    Number.isInteger(payload.currentTarget.locker) &&
    Number.isInteger(payload.currentTarget.routeId)
  );
}

function hasValidBulkSkipResult(entry) {
  return (
    entry &&
    typeof entry === "object" &&
    (entry.service === "cleaning" || entry.service === "storing") &&
    Number.isInteger(entry.locker) &&
    (entry.result === "skipped" || entry.result === "noop") &&
    (entry.skipAnchor === "startedAt" || entry.skipAnchor === "readyAt" || entry.skipAnchor === null) &&
    (entry.skipEffect === "service-reduced" || entry.skipEffect === "overdue-increased" || entry.skipEffect === null)
  );
}

async function main() {
  const failures = [];
  const report = {};

  const devInfo = await request("/api/dev");
  report.devInfo = devInfo.status;
  ensure(devInfo.status === 200, failures, `/api/dev expected 200, got ${devInfo.status}`);
  if (devInfo.status === 200) {
    ensure(hasToolId(devInfo.payload, "skip-interval"), failures, `/api/dev missing tool id "skip-interval"`);
    ensure(hasToolId(devInfo.payload, "coin-mqtt"), failures, `/api/dev missing tool id "coin-mqtt"`);
    ensure(hasToolId(devInfo.payload, "keypad"), failures, `/api/dev missing tool id "keypad"`);
    ensure(hasToolId(devInfo.payload, "clear-all-data"), failures, `/api/dev missing tool id "clear-all-data"`);
    ensure(hasValidCurrentTarget(devInfo.payload), failures, `/api/dev currentTarget missing or invalid`);
  }

  const lockers = await request("/api/lockers");
  report.lockers = lockers.status;
  ensure(lockers.status === 200, failures, `/api/lockers expected 200, got ${lockers.status}`);
  ensure(Array.isArray(lockers.payload), failures, `/api/lockers expected array payload`);
  const lockerList = Array.isArray(lockers.payload) ? lockers.payload : [];

  const bulkSkipN = await request("/api/dev/lockers/skip-interval", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ n: 1 }),
  });
  report.bulkSkipN = bulkSkipN.status;
  ensure(bulkSkipN.status === 200, failures, `/api/dev/lockers/skip-interval with {n:1} expected 200, got ${bulkSkipN.status}`);
  if (bulkSkipN.status === 200) {
    ensure(Array.isArray(bulkSkipN.payload?.results), failures, `bulk skip response missing results array`);
    ensure(hasValidCurrentTarget(bulkSkipN.payload), failures, `bulk skip response missing valid currentTarget`);
    if (Array.isArray(bulkSkipN.payload?.results)) {
      ensure(
        bulkSkipN.payload.results.length === lockerList.length,
        failures,
        `bulk skip results should include every locker; expected ${lockerList.length}, got ${bulkSkipN.payload.results.length}`
      );
      ensure(
        bulkSkipN.payload.results.every(hasValidBulkSkipResult),
        failures,
        `bulk skip results contain invalid entries`
      );
    }
  }

  const bulkSkipMinutes = await request("/api/dev/lockers/skip-interval", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ minutes: 2 }),
  });
  report.bulkSkipMinutes = bulkSkipMinutes.status;
  ensure(bulkSkipMinutes.status === 200, failures, `/api/dev/lockers/skip-interval with {minutes:2} expected 200, got ${bulkSkipMinutes.status}`);

  const bulkSkipIntervals = await request("/api/dev/lockers/skip-interval", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ intervals: 3 }),
  });
  report.bulkSkipIntervals = bulkSkipIntervals.status;
  ensure(bulkSkipIntervals.status === 200, failures, `/api/dev/lockers/skip-interval with {intervals:3} expected 200, got ${bulkSkipIntervals.status}`);

  const bulkSkipInvalid = await request("/api/dev/lockers/skip-interval", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ n: 0 }),
  });
  report.bulkSkipInvalid = bulkSkipInvalid.status;
  ensure(bulkSkipInvalid.status === 400, failures, `/api/dev/lockers/skip-interval with invalid n expected 400, got ${bulkSkipInvalid.status}`);

  const target = devInfo.payload?.currentTarget || lockerList.find((locker) => locker?.service && locker?.locker) || null;
  if (target) {
    const scopedSkip = await request(`/api/dev/lockers/${target.service}/${target.locker}/skip-interval`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 1 }),
    });
    report.scopedSkip = scopedSkip.status;
    ensure(scopedSkip.status < 500, failures, `scoped skip compatibility route returned ${scopedSkip.status}`);
  }

  const coinGlobal = await request("/api/dev/coins/mqtt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: 1, publishMqtt: false }),
  });
  report.coinGlobal = coinGlobal.status;
  ensure(coinGlobal.status < 500, failures, `/api/dev/coins/mqtt global payment returned ${coinGlobal.status}`);

  const coinInvalidPair = await request("/api/dev/coins/mqtt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: 1, service: "cleaning" }),
  });
  report.coinInvalidPair = coinInvalidPair.status;
  ensure(coinInvalidPair.status === 400, failures, `/api/dev/coins/mqtt invalid service/locker pair expected 400, got ${coinInvalidPair.status}`);

  const coinNegative = await request("/api/dev/coins/mqtt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: -1 }),
  });
  report.coinNegative = coinNegative.status;
  ensure(coinNegative.status === 400, failures, `/api/dev/coins/mqtt negative amount expected 400, got ${coinNegative.status}`);

  const keypadOk = await request("/api/keypad", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ character: "1" }),
  });
  report.keypadOk = keypadOk.status;
  ensure(keypadOk.status === 200, failures, `/api/keypad expected 200 for one letter/number, got ${keypadOk.status}`);

  const keypadEmpty = await request("/api/keypad", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ character: "" }),
  });
  report.keypadEmpty = keypadEmpty.status;
  ensure(keypadEmpty.status === 400, failures, `/api/keypad expected 400 for empty character, got ${keypadEmpty.status}`);

  if (failures.length > 0) {
    console.error("smoke-devtools: failed");
    console.error(JSON.stringify(report, null, 2));
    for (const failure of failures) {
      console.error(`- ${failure}`);
    }
    process.exit(1);
  }

  console.log("smoke-devtools: ok");
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error("smoke-devtools: failed");
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
