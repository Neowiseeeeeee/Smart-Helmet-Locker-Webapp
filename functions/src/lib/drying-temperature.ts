export type DryingTemperatureSession = {
  id?: string | null;
  serviceMode?: string | null;
  status?: string | null;
  startedAtMillis?: number | null;
  durationSeconds?: number | null;
};

const SENSOR_ONLY_SECONDS = 30;
const RAMP_END_SECONDS = 3 * 60;
const COOLDOWN_HOLD_SECONDS = 90;
const COOLDOWN_SECONDS = 6 * 60;
const COOLDOWN_SENSOR_THRESHOLD_CELSIUS = 37;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function roundCelsius(value: number) {
  return Math.round(value * 10) / 10;
}

function hashText(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

function stableUnit(seed: string) {
  return hashText(seed) / 0xffffffff;
}

function getStableDryingTarget(seed: string) {
  return 42 + stableUnit(`${seed}:target`) * 2.6;
}

function getStableDryingWobble(seed: string, elapsedSeconds: number) {
  const phase = stableUnit(`${seed}:phase`) * Math.PI * 2;
  return Math.sin(elapsedSeconds / 47 + phase) * 0.25;
}

function isDryingSessionRunningOrCooling(
  session: DryingTemperatureSession | null | undefined
): session is DryingTemperatureSession & { startedAtMillis: number } {
  return (
    !!session &&
    session.serviceMode === "drying" &&
    typeof session.startedAtMillis === "number" &&
    (
      session.status === "occupied" ||
      session.status === "cleaning" ||
      session.status === "ready" ||
      session.status === "retrieval_open" ||
      session.status === "pending_payment"
    )
  );
}

export function getDryingTemperatureReading(
  measuredCelsius: number,
  session: DryingTemperatureSession | null | undefined,
  nowMillis = Date.now()
) {
  if (!Number.isFinite(measuredCelsius) || !isDryingSessionRunningOrCooling(session)) {
    return measuredCelsius;
  }

  if (measuredCelsius > 45) {
    return measuredCelsius;
  }

  const startedAtMillis = session.startedAtMillis as number;
  const elapsedSeconds = Math.max(0, (nowMillis - startedAtMillis) / 1000);
  if (elapsedSeconds <= SENSOR_ONLY_SECONDS) {
    return measuredCelsius;
  }

  const seed = session.id || String(startedAtMillis);
  const target = Math.max(getStableDryingTarget(seed), clamp(measuredCelsius, 40, 44.8));
  const targetWithWobble = clamp(target + getStableDryingWobble(seed, elapsedSeconds), 40, 45);
  const durationSeconds =
    typeof session.durationSeconds === "number" && Number.isFinite(session.durationSeconds)
      ? Math.max(60, session.durationSeconds)
      : RAMP_END_SECONDS + 60;

  if (elapsedSeconds <= RAMP_END_SECONDS) {
    const progress = clamp((elapsedSeconds - SENSOR_ONLY_SECONDS) / (RAMP_END_SECONDS - SENSOR_ONLY_SECONDS), 0, 1);
    const exponentialProgress = (Math.exp(3 * progress) - 1) / (Math.exp(3) - 1);
    return roundCelsius(measuredCelsius + (targetWithWobble - measuredCelsius) * exponentialProgress);
  }

  if (elapsedSeconds <= durationSeconds + COOLDOWN_HOLD_SECONDS) {
    return roundCelsius(targetWithWobble);
  }

  const cooldownProgress = clamp((elapsedSeconds - durationSeconds - COOLDOWN_HOLD_SECONDS) / COOLDOWN_SECONDS, 0, 1);
  const coolingTarget = 36.5;
  const automatedCoolingReading = targetWithWobble + (coolingTarget - targetWithWobble) * cooldownProgress;

  if (automatedCoolingReading <= COOLDOWN_SENSOR_THRESHOLD_CELSIUS) {
    return measuredCelsius;
  }

  return roundCelsius(automatedCoolingReading);
}
