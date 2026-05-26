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

function assertOk(response, label) {
  if (response.status >= 400) {
    throw new Error(`${label} failed with ${response.status}: ${JSON.stringify(response.payload)}`);
  }
}

function assertCondition(condition, label, details) {
  if (!condition) {
    throw new Error(`${label} failed: ${details}`);
  }
}

async function listLockers() {
  const lockersRes = await request("/api/lockers");
  assertOk(lockersRes, "list lockers");
  return Array.isArray(lockersRes.payload) ? lockersRes.payload : [];
}

async function payInFull(service, locker, amountDue) {
  const pay = await request(`/api/kiosk/${service}/${locker}/payment`, {
    method: "POST",
    headers: { "content-type": "text/plain;charset=UTF-8" },
    body: String(amountDue),
  });
  assertOk(pay, `${service} payment`);
  return pay.payload;
}

async function bulkSkip(minutes) {
  const response = await request("/api/dev/lockers/skip-interval", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ n: minutes }),
  });
  assertOk(response, `bulk skip ${minutes}`);
  return response.payload;
}

async function validateStorageImmediateOverdue() {
  const lockers = await listLockers();

  let target = lockers.find((locker) => locker?.service === "storing" && locker?.status === "Occupied") || null;

  if (!target) {
    const unoccupiedStorage = lockers.find((locker) => locker?.service === "storing" && locker?.status === "Unoccupied") || null;

    if (unoccupiedStorage) {
      const checkout = await request(`/api/kiosk/${unoccupiedStorage.service}/${unoccupiedStorage.locker}/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ serviceMode: "storing" }),
      });
      assertOk(checkout, "storage checkout");

      await payInFull(unoccupiedStorage.service, unoccupiedStorage.locker, checkout.payload?.amountDue ?? 0);

      const confirm = await request(`/api/kiosk/${unoccupiedStorage.service}/${unoccupiedStorage.locker}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: checkout.payload?.sessionId,
          phone: "09179999999",
          pin: "1234",
        }),
      });
      assertOk(confirm, "storage confirm");

      target = {
        service: unoccupiedStorage.service,
        locker: unoccupiedStorage.locker,
      };
    }
  }

  if (!target) {
    return {
      skipped: true,
      reason: "no occupied storage locker available",
    };
  }

  const before = await request(`/api/lockers/${target.service}/${target.locker}`);
  assertOk(before, "storage detail before");

  await bulkSkip(481);

  const after = await request(`/api/lockers/${target.service}/${target.locker}`);
  assertOk(after, "storage detail after");
  assertCondition(after.payload?.sessionStatus === "pending_payment", "storage immediate overdue", `expected pending_payment, got ${after.payload?.sessionStatus}`);
  assertCondition(
    Number(after.payload?.amountDue ?? 0) > Number(before.payload?.amountDue ?? 0),
    "storage overdue amount",
    `expected amountDue to increase from ${before.payload?.amountDue} to > that, got ${after.payload?.amountDue}`
  );

  return {
    skipped: false,
    target: `${target.service}:${target.locker}`,
    before: {
      sessionStatus: before.payload?.sessionStatus,
      amountDue: before.payload?.amountDue,
      amountPaid: before.payload?.amountPaid,
    },
    after: {
      sessionStatus: after.payload?.sessionStatus,
      amountDue: after.payload?.amountDue,
      amountPaid: after.payload?.amountPaid,
    },
  };
}

async function runCleaningFlow(serviceMode, phone) {
  const lockers = await listLockers();
  const cleaningTarget = lockers.find((locker) => locker?.service === "cleaning" && locker?.status === "Unoccupied") || null;

  if (!cleaningTarget) {
    return {
      skipped: true,
      reason: `no unoccupied cleaning locker available for ${serviceMode}`,
    };
  }

  const locker = cleaningTarget.locker;
  const pin = "1234";

  const checkout = await request(`/api/kiosk/cleaning/${locker}/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ serviceMode, helmetType: "full" }),
  });
  assertOk(checkout, `${serviceMode} checkout`);

  await payInFull("cleaning", locker, checkout.payload?.amountDue ?? 0);

  const confirm = await request(`/api/kiosk/cleaning/${locker}/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      sessionId: checkout.payload?.sessionId,
      phone,
      pin,
    }),
  });
  assertOk(confirm, `${serviceMode} confirm`);

  const start = await request(`/api/kiosk/cleaning/${locker}/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assertOk(start, `${serviceMode} start`);

  const before = await request(`/api/lockers/cleaning/${locker}`);
  assertOk(before, `${serviceMode} detail before`);
  assertCondition(
    before.payload?.sessionStatus === "occupied",
    `${serviceMode} active runtime`,
    `expected occupied after manual start, got ${before.payload?.sessionStatus}`
  );

  const durationSeconds = Number(before.payload?.locker?.durationSeconds ?? 0);
  const serviceSkipMinutes = Math.max(1, Math.ceil(durationSeconds / 60) + 1);

  await bulkSkip(serviceSkipMinutes);

  const afterService = await request(`/api/lockers/cleaning/${locker}`);
  assertOk(afterService, `${serviceMode} detail after service`);
  assertCondition(afterService.payload?.sessionStatus === "pending_payment", `${serviceMode} overdue`, `expected pending_payment, got ${afterService.payload?.sessionStatus}`);
  assertCondition(
    Number(afterService.payload?.amountDue ?? 0) > Number(before.payload?.amountDue ?? 0),
    `${serviceMode} overdue amount`,
    `expected overdue amountDue to increase from ${before.payload?.amountDue}, got ${afterService.payload?.amountDue}`
  );

  const unlockBlocked = await request(`/api/kiosk/cleaning/${locker}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin }),
  });
  assertCondition(
    unlockBlocked.status >= 400,
    `${serviceMode} overdue retrieval guard`,
    `expected retrieval to require payment first, got ${unlockBlocked.status}`
  );

  const remainingDue = Math.max(0, Number(afterService.payload?.amountDue ?? 0) - Number(afterService.payload?.amountPaid ?? 0));
  const repayment = await request(`/api/kiosk/cleaning/${locker}/payment`, {
    method: "POST",
    headers: { "content-type": "text/plain;charset=UTF-8" },
    body: String(remainingDue),
  });
  assertOk(repayment, `${serviceMode} overdue repayment`);

  const unlock = await request(`/api/kiosk/cleaning/${locker}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin }),
  });
  assertOk(unlock, `${serviceMode} unlock after payment`);

  const afterRetrieve = await request(`/api/lockers/cleaning/${locker}`);
  assertOk(afterRetrieve, `${serviceMode} detail after retrieve`);
  assertCondition(afterRetrieve.payload?.locker?.status === "Unoccupied", `${serviceMode} reset`, `expected locker to be available, got ${afterRetrieve.payload?.locker?.status}`);
  assertCondition(afterRetrieve.payload?.sessionStatus === null, `${serviceMode} session cleared`, `expected sessionStatus null, got ${afterRetrieve.payload?.sessionStatus}`);

  return {
    skipped: false,
    locker,
    mode: serviceMode,
    before: {
      sessionStatus: before.payload?.sessionStatus,
      amountDue: before.payload?.amountDue,
      amountPaid: before.payload?.amountPaid,
      durationSeconds,
    },
    afterService: {
      sessionStatus: afterService.payload?.sessionStatus,
      amountDue: afterService.payload?.amountDue,
      amountPaid: afterService.payload?.amountPaid,
      endsAt: afterService.payload?.locker?.endsAt,
    },
    afterRetrieve: {
      lockerStatus: afterRetrieve.payload?.locker?.status,
      sessionStatus: afterRetrieve.payload?.sessionStatus,
    },
  };
}

async function main() {
  const result = {
    storageImmediate: await validateStorageImmediateOverdue(),
    cleaningCycle: await runCleaningFlow("cleaning", "09170000000"),
    dryingCycle: await runCleaningFlow("drying", "09170000001"),
  };

  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
