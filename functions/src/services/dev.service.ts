import { Timestamp } from "firebase-admin/firestore";
import {
  DEFAULT_CLEANING_DURATION_SECONDS,
  DEFAULT_MACHINE_ID,
  DEFAULT_MQTT_BASE_TOPIC,
  DEFAULT_STORING_DURATION_SECONDS,
  LOCKER_LAYOUT,
  getLockerDocId,
  type ServiceType
} from "../domain/layout.js";
import { db } from "../lib/firebase.js";
import { resolveSkipAnchor, type SkipAnchor, type SkipEffect } from "../lib/dev-tools.js";
import { publishMqttCommand } from "../lib/mqtt.js";
import { ensureSeedData } from "../lib/seed.js";
import { applyDevicePayment, applyPayment, getCurrentDevTarget, getLockerDetail, syncPublicKioskViews } from "../lib/state.js";
import type { SessionDoc } from "../lib/types.js";

const NO_PENDING_PAYMENT_HINT = "No pending payment session found. Trigger checkout or retrieval payment first.";
const DEV_CLEARABLE_COLLECTIONS = [
  "sessions",
  "alerts",
  "faults",
  "users",
  "analytics_daily",
  "security_events",
  "admin_logs",
  "device_commands",
  "device_events",
  "public_kiosk_views",
  "public_keypad",
  "admin_sessions"
] as const;

type ClearCollectionName = (typeof DEV_CLEARABLE_COLLECTIONS)[number];

type SkipLockerResult = {
  service: ServiceType;
  locker: number;
  sessionId: string | null;
  skippedSeconds: number;
  skippedMinutes: number;
  skipAnchor: SkipAnchor | null;
  skipEffect: SkipEffect | null;
  amountDue: number | null;
  amountPaid: number | null;
  sessionStatus: string | null;
  result: "skipped" | "noop";
};

const DEV_SKIP_SESSION_STATUSES: Array<SessionDoc["status"]> = [
  "pending_payment",
  "awaiting_start",
  "occupied",
  "cleaning",
  "ready",
  "retrieval_open"
];

async function clearCollection(collectionName: ClearCollectionName) {
  const pageSize = 200;
  let deleted = 0;

  while (true) {
    const snap = await db.collection(collectionName).limit(pageSize).get();
    if (snap.empty) {
      break;
    }

    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
    deleted += snap.size;

    if (snap.size < pageSize) {
      break;
    }
  }

  return deleted;
}

async function resetMachineRuntimeState() {
  const now = Timestamp.now();
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      wifi: true,
      water: 100,
      lastMachineTelemetryAt: now,
      updatedAt: now
    },
    { merge: true }
  );

  await db.collection("machine_settings").doc(DEFAULT_MACHINE_ID).set(
    {
      durations: {
        cleaning: DEFAULT_CLEANING_DURATION_SECONDS,
        storing: DEFAULT_STORING_DURATION_SECONDS
      },
      updatedAt: now
    },
    { merge: true }
  );
}

async function resetLockersRuntimeState() {
  const now = Timestamp.now();
  const batch = db.batch();

  for (const layout of LOCKER_LAYOUT) {
    const ref = db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, layout.service, layout.locker));
    batch.set(
      ref,
      {
        machineId: DEFAULT_MACHINE_ID,
        service: layout.service,
        locker: layout.locker,
        enabled: true,
        occupied: false,
        mode: null,
        temperature: layout.service === "cleaning" ? 25 : 0,
        humidity: layout.service === "cleaning" ? 50 : 0,
        gas: 0,
        uv: layout.service === "cleaning" ? 100 : 0,
        remainingSeconds: 0,
        currentSessionId: null,
        door: true,
        helmet: false,
        fuse: false,
        lastTelemetryAt: null,
        updatedAt: now
      },
      { merge: true }
    );
  }

  await batch.commit();
  return LOCKER_LAYOUT.length;
}

async function findLockerSessionForDevTools(service: ServiceType, locker: number) {
  const sessionSnap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("service", "==", service)
    .where("locker", "==", locker)
    .where("status", "in", DEV_SKIP_SESSION_STATUSES)
    .orderBy("createdAt", "desc")
    .limit(1)
    .get();

  if (sessionSnap.empty) {
    return null;
  }

  const current = sessionSnap.docs[0];

  return {
    sessionRef: current.ref,
    sessionId: current.id,
    session: current.data() as SessionDoc
  };
}

async function buildSkipResult(
  service: ServiceType,
  locker: number,
  normalizedMinutes: number,
  result: SkipLockerResult["result"],
  payload?: {
    sessionId?: string | null;
    skipAnchor?: SkipAnchor | null;
    skipEffect?: SkipEffect | null;
    amountDue?: number | null;
    amountPaid?: number | null;
    sessionStatus?: string | null;
  }
): Promise<SkipLockerResult> {
  const detail = payload?.amountDue !== undefined || payload?.amountPaid !== undefined || payload?.sessionStatus !== undefined
    ? null
    : await getLockerDetail(service, locker);

  return {
    service,
    locker,
    sessionId: payload?.sessionId ?? detail?.sessionId ?? null,
    skippedSeconds: normalizedMinutes * 60,
    skippedMinutes: normalizedMinutes,
    skipAnchor: payload?.skipAnchor ?? null,
    skipEffect: payload?.skipEffect ?? null,
    amountDue: payload?.amountDue ?? detail?.amountDue ?? null,
    amountPaid: payload?.amountPaid ?? detail?.amountPaid ?? null,
    sessionStatus: payload?.sessionStatus ?? detail?.sessionStatus ?? null,
    result
  };
}

async function skipLockerMinutesInternal(service: ServiceType, locker: number, minutes: number, strict: boolean) {
  const normalizedMinutes = Math.max(1, Math.floor(minutes));
  void strict;
  const lockerSession = await findLockerSessionForDevTools(service, locker);
  if (!lockerSession) {
    return buildSkipResult(service, locker, normalizedMinutes, "skipped", {
      skipAnchor: null,
      skipEffect: null
    });
  }

  const { sessionRef, sessionId, session } = lockerSession;

  const skippedSeconds = normalizedMinutes * 60;
  const skippedMillis = skippedSeconds * 1000;
  const updates: Partial<SessionDoc> = {};
  const startedAtMillis = session.startedAt?.toMillis() || null;
  const readyAtMillis = session.readyAt?.toMillis() || null;

  const { anchor, effect } = resolveSkipAnchor({
    service: session.service,
    serviceMode: session.serviceMode,
    status: session.status,
    startedAtMillis,
    readyAtMillis,
    resumeStatus: session.resumeStatus || null
  });

  if (anchor === "startedAt") {
    const sourceStartedAtMillis = session.startedAt?.toMillis() || startedAtMillis;
    if (sourceStartedAtMillis) {
      updates.startedAt = Timestamp.fromMillis(sourceStartedAtMillis - skippedMillis);
    }
  }

  if (anchor === "readyAt" && session.readyAt) {
    updates.readyAt = Timestamp.fromMillis(session.readyAt.toMillis() - skippedMillis);
  }

  if (!updates.startedAt && !updates.readyAt) {
    updates.createdAt = Timestamp.fromMillis(session.createdAt.toMillis() - skippedMillis);

    if (session.paidAt) {
      updates.paidAt = Timestamp.fromMillis(session.paidAt.toMillis() - skippedMillis);
    }

    // If no runtime anchor is present, shift checkout timing so dev skip still advances this locker.
    if (!updates.createdAt && !updates.paidAt) {
      return buildSkipResult(service, locker, normalizedMinutes, "skipped", {
        sessionId,
        skipAnchor: anchor,
        skipEffect: effect
      });
    }
  }

  await sessionRef.update({
    ...updates
  });

  const updatedDetail = await getLockerDetail(service, locker);

  return {
    service,
    locker,
    sessionId,
    skippedSeconds,
    skippedMinutes: normalizedMinutes,
    skipAnchor: anchor,
    skipEffect: effect,
    amountDue: updatedDetail?.amountDue ?? null,
    amountPaid: updatedDetail?.amountPaid ?? null,
    sessionStatus: updatedDetail?.sessionStatus ?? null,
    result: "skipped" as const
  };
}

export async function getDevToolsState() {
  return {
    currentTarget: await getCurrentDevTarget()
  };
}

export async function skipLockerMinutes(service: ServiceType, locker: number, minutes: number) {
  return skipLockerMinutesInternal(service, locker, minutes, true);
}

export async function skipAllLockerMinutes(minutes: number) {
  const normalizedMinutes = Math.max(1, Math.floor(minutes));
  const results = await Promise.all(
    LOCKER_LAYOUT.map((layout) => skipLockerMinutesInternal(layout.service, layout.locker, normalizedMinutes, false))
  );

  await syncPublicKioskViews();

  return {
    skippedMinutes: normalizedMinutes,
    skippedSeconds: normalizedMinutes * 60,
    currentTarget: await getCurrentDevTarget(),
    results
  };
}

export async function simulateCoinViaMqtt(payload: {
  amount: number;
  service?: ServiceType;
  locker?: number;
  publishMqtt?: boolean;
  topic?: string;
}) {
  const amount = payload.amount;

  let payment;
  if (typeof payload.service === "string" && typeof payload.locker === "number") {
    try {
      payment = await applyPayment(payload.service, payload.locker, amount);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "No pending payment session found") {
        throw error;
      }

      const latestDetail = await getLockerDetail(payload.service, payload.locker);
      if (latestDetail?.sessionStatus === "pending_payment") {
        payment = await applyPayment(payload.service, payload.locker, amount);
      } else {
        throw new Error(NO_PENDING_PAYMENT_HINT);
      }
    }
  } else {
    payment = await applyDevicePayment(amount);
  }

  const shouldPublishMqtt = payload.publishMqtt !== false;
  const mqttTopic = (payload.topic || process.env.DEV_MQTT_COIN_TOPIC || `${DEFAULT_MQTT_BASE_TOPIC}/coin`).trim();
  let mqttPublished = false;
  let mqttError: string | null = null;

  if (shouldPublishMqtt && mqttTopic) {
    const mqttPayload = JSON.stringify({
      amount,
      service: payload.service || null,
      locker: typeof payload.locker === "number" ? payload.locker : null,
      source: "dev-tool",
      createdAt: new Date().toISOString()
    });

    try {
      await publishMqttCommand(mqttTopic, mqttPayload);
      mqttPublished = true;
    } catch (error) {
      mqttError = error instanceof Error ? error.message : "Unable to publish MQTT coin event";
    }
  }

  return {
    payment,
    mqttPublished,
    mqttTopic: shouldPublishMqtt ? mqttTopic || null : null,
    mqttError
  };
}

export async function clearAllData() {
  await ensureSeedData();

  const deletedCollections: Partial<Record<ClearCollectionName, number>> = {};
  for (const collectionName of DEV_CLEARABLE_COLLECTIONS) {
    deletedCollections[collectionName] = await clearCollection(collectionName);
  }

  await resetMachineRuntimeState();
  const lockersReset = await resetLockersRuntimeState();
  await syncPublicKioskViews();

  return {
    deletedCollections,
    lockersReset,
    clearedAt: new Date().toISOString()
  };
}
