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

function toLockerKey(locker) {
  return `${locker.service}:${locker.locker}`;
}

async function assertLockerListDetailConsistency() {
  const list = await request("/api/lockers");
  if (list.status !== 200 || !Array.isArray(list.payload)) {
    throw new Error(`Expected /api/lockers 200 array, got ${list.status}`);
  }

  for (const locker of list.payload) {
    if (!locker?.service || !locker?.locker) {
      continue;
    }

    const detail = await request(`/api/lockers/${locker.service}/${locker.locker}`);
    if (detail.status !== 200 || !detail.payload?.locker) {
      throw new Error(`Expected /api/lockers/${locker.service}/${locker.locker} 200 locker payload, got ${detail.status}`);
    }

    const listStatus = `${locker.status || ""}:${locker.sessionStatus || ""}`;
    const detailStatus = `${detail.payload.locker.status || ""}:${detail.payload.sessionStatus || ""}`;
    if (listStatus !== detailStatus) {
      throw new Error(
        `Locker mismatch ${toLockerKey(locker)} list=${listStatus} detail=${detailStatus}`
      );
    }
  }
}

async function assertSkipEndpointNever500() {
  const skip = await request("/api/dev/lockers/skip-interval", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({ n: 1 })
  });

  if (skip.status >= 500) {
    throw new Error(`Skip endpoint returned ${skip.status}: ${JSON.stringify(skip.payload)}`);
  }
}

async function main() {
  await assertLockerListDetailConsistency();
  await assertSkipEndpointNever500();
  console.log("smoke-stability: ok");
}

main().catch((error) => {
  console.error("smoke-stability: failed");
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
