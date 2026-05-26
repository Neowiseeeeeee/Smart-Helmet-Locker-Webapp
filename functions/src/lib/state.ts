import bcrypt from "bcryptjs";
import { Timestamp } from "firebase-admin/firestore";
import { db } from "./firebase.js";
import {
  DEFAULT_CLEANING_DURATION_SECONDS,
  DEFAULT_HELMET_TYPE_ID,
  DEFAULT_MACHINE_ID,
  DEFAULT_MQTT_BASE_TOPIC,
  DEFAULT_OVERDUE_CHARGE_CAP_PHP,
  DEFAULT_RETRIEVAL_GRACE_SECONDS,
  DEFAULT_PRICES,
  DEFAULT_STORING_DURATION_SECONDS,
  DEFAULT_TRANSACTION_LOG_RETENTION_DAYS,
  HELMET_TYPE_DEFAULTS,
  LOCKER_LAYOUT,
  type DeviceCommandAction,
  type HelmetTypeId,
  type PricingService,
  type ServiceMode,
  type ServiceType,
  type SessionStatus,
  getCommandTopic,
  getLockerDocId,
  getLockerLayoutById,
  getLockerLayoutByService,
  getPhysicalSlotId
} from "./layout.js";
import { publishMqttCommand } from "./mqtt.js";
import { publishRealtimeChanges, type RealtimeTarget } from "./realtime.js";
import { getDryingTemperatureReading } from "./drying-temperature.js";
import {
  getRecurringBillingStartMillis as getRecurringBillingStartMillisFromLifecycle,
  getRecurringGraceSeconds as getRecurringGraceSecondsFromLifecycle,
  getRecurringOverdueCycles as getRecurringOverdueCyclesFromLifecycle,
  getRecurringResumeStatus as getRecurringResumeStatusFromLifecycle,
  getSessionServiceEndsAtMillis,
  isRecurringResumeStatus as isRecurringResumeStatusFromLifecycle,
  isStorageLifecycleSession,
  normalizeSessionLifecycle,
  type SessionLifecycleSnapshot
} from "./session-lifecycle.js";
import type {
  AdminLogDoc,
  AlertDoc,
  FaultDoc,
  LockerDoc,
  MachineDoc,
  PublicKioskViewDoc,
  SecurityEventDoc,
  SessionDoc
} from "./types.js";

const ACTIVE_SESSION_STATUSES: SessionStatus[] = [
  "awaiting_start",
  "occupied",
  "cleaning",
  "ready",
  "retrieval_open"
];
const CHECKOUT_SESSION_STATUSES: SessionStatus[] = ["pending_payment", ...ACTIVE_SESSION_STATUSES];
const MAX_UNLOCK_ATTEMPTS = Number(process.env.MAX_UNLOCK_ATTEMPTS || 5);
const UNLOCK_LOCKOUT_MINUTES = Number(process.env.UNLOCK_LOCKOUT_MINUTES || 15);
const OTP_CODE_LENGTH = 6;
const OTP_EXPIRES_IN_SECONDS = Math.max(60, Number(process.env.OTP_EXPIRES_IN_SECONDS || 300));
const OTP_MAX_ATTEMPTS = Math.max(1, Number(process.env.OTP_MAX_ATTEMPTS || 5));
const OTP_RECOVERY_COLLECTION = "otp_recoveries";
const OTP_MQTT_TOPIC = (process.env.OTP_MQTT_TOPIC || "helmerry/otp").trim() || "helmerry/otp";
const MESSAGE_MQTT_TOPIC =
  (process.env.MESSAGE_MQTT_TOPIC || `${DEFAULT_MQTT_BASE_TOPIC}/message`).trim() || `${DEFAULT_MQTT_BASE_TOPIC}/message`;
const STORAGE_ENDING_REMINDER_SECONDS = Number.isFinite(Number(process.env.STORAGE_ENDING_REMINDER_SECONDS))
  ? Math.max(60, Number(process.env.STORAGE_ENDING_REMINDER_SECONDS))
  : 15 * 60;
const CLEANING_ENDING_REMINDER_SECONDS = Number.isFinite(Number(process.env.CLEANING_ENDING_REMINDER_SECONDS))
  ? Math.max(60, Number(process.env.CLEANING_ENDING_REMINDER_SECONDS))
  : 2 * 60;
const PAYMENT_OPEN_MQTT_TOPIC = `${DEFAULT_MQTT_BASE_TOPIC}/open-payment`;
const PAYMENT_CLOSE_MQTT_TOPIC = `${DEFAULT_MQTT_BASE_TOPIC}/close-payment`;
const PAYMENT_IDLE_TIMEOUT_SECONDS = Math.max(30, Number(process.env.PAYMENT_IDLE_TIMEOUT_SECONDS || 120));
const PAYMENT_IDLE_TIMEOUT_MS = PAYMENT_IDLE_TIMEOUT_SECONDS * 1000;
const RETRIEVAL_GRACE_SECONDS = Number.isFinite(DEFAULT_RETRIEVAL_GRACE_SECONDS)
  ? Math.max(0, DEFAULT_RETRIEVAL_GRACE_SECONDS)
  : 0;
const ALERT_MESSAGE_MAX_LENGTH = 280;
const ANALYTICS_WARNING_HISTORY_UNAVAILABLE = "analytics_history_unavailable";
const MACHINE_TELEMETRY_STALE_SECONDS = Number(process.env.MACHINE_TELEMETRY_STALE_SECONDS || 90);
const VOC_COOLDOWN_DELAY_SECONDS = 30;
const VOC_COOLDOWN_DROP_PPM = 60;
const PUBLIC_REALTIME_TARGETS: RealtimeTarget[] = ["public-lockers", "locker-detail"];
const PUBLIC_LOCKER_DETAIL_TARGETS: RealtimeTarget[] = ["locker-detail"];
const ADMIN_ALL_TARGETS: RealtimeTarget[] = [
  "alerts",
  "admin-dashboard",
  "admin-analytics",
  "admin-operations",
  "admin-maintenance",
  "admin-users",
  "admin-reports",
  "admin-logs",
  "admin-account"
];
const ADMIN_ACCOUNT_TARGETS: RealtimeTarget[] = ["admin-account"];
const ADMIN_SECURITY_TARGETS: RealtimeTarget[] = ["admin-dashboard"];
const ADMIN_ALERT_TARGETS: RealtimeTarget[] = ["alerts", "admin-dashboard", "admin-maintenance", "admin-users", "admin-reports"];
const ADMIN_FAULT_TARGETS: RealtimeTarget[] = ["admin-dashboard", "admin-maintenance"];
const ADMIN_MACHINE_TARGETS: RealtimeTarget[] = ["admin-dashboard", "admin-maintenance", "admin-account"];
const ADMIN_PRICE_TARGETS: RealtimeTarget[] = ["admin-dashboard", "admin-analytics", "admin-operations", "admin-account"];
const ADMIN_LOCKER_CONTROL_TARGETS: RealtimeTarget[] = ["admin-dashboard", "admin-operations", "admin-maintenance"];
const ADMIN_SESSION_TARGETS: RealtimeTarget[] = [
  "admin-dashboard",
  "admin-analytics",
  "admin-operations",
  "admin-maintenance",
  "admin-users",
  "admin-logs"
];
const PUBLIC_KIOSK_VIEWS_COLLECTION = "public_kiosk_views";
const TRANSACTION_LOG_DELETE_BATCH_SIZE = 450;
const paymentIdleTimeoutBySession = new Map<string, NodeJS.Timeout>();

type StoredSession = SessionDoc & { id: string };
type HelmetTypeOption = { id: string; name: string };
type LockerFlowMetadata = {
  availableModes: ServiceMode[];
  requiresManualStart: boolean;
  requiresHelmetType: boolean;
  helmetTypes: HelmetTypeOption[];
};
type ModePolicy = {
  mode: ServiceMode;
  helmetType: HelmetTypeId | null;
  amountDue: number;
  durationSeconds: number;
  requiresManualStart: boolean;
  requiresHelmetType: boolean;
};

type QueueCommandOptions = {
  payload?: string;
};

type CompletedTransactionLogsQuery = {
  page: number;
  pageSize: number;
  mode: "all" | "storing" | "cleaning" | "drying";
  phone?: string;
  lockerId?: number;
  from?: string;
  to?: string;
};

type CompletedTransactionLogsExportQuery = Omit<CompletedTransactionLogsQuery, "page" | "pageSize">;

type OtpRecoveryDoc = {
  machineId: string;
  service: ServiceType;
  locker: number;
  phone: string;
  sessionId: string;
  otpHash: string;
  attempts: number;
  maxAttempts: number;
  createdAt: FirebaseFirestore.Timestamp;
  expiresAt: FirebaseFirestore.Timestamp;
  verifiedAt: FirebaseFirestore.Timestamp | null;
  consumedAt: FirebaseFirestore.Timestamp | null;
};

type StoredOtpRecovery = OtpRecoveryDoc & { id: string };

function currentTimestamp() {
  return Timestamp.now();
}

function clearPaymentIdleTimeout(sessionId: string) {
  const timeout = paymentIdleTimeoutBySession.get(sessionId);
  if (!timeout) {
    return;
  }

  clearTimeout(timeout);
  paymentIdleTimeoutBySession.delete(sessionId);
}

function getSessionOutstandingDue(session: Pick<SessionDoc, "amountDue" | "amountPaid">) {
  return Math.max(0, session.amountDue - session.amountPaid);
}

async function publishOpenPaymentTransaction(amount: number) {
  const normalizedAmount = Number.isFinite(amount) ? Number(Math.max(0, amount).toFixed(2)) : 0;
  await publishMqttCommand(
    PAYMENT_OPEN_MQTT_TOPIC,
    JSON.stringify({
      amount: normalizedAmount
    })
  );
}

async function publishClosePaymentTransaction() {
  await publishMqttCommand(PAYMENT_CLOSE_MQTT_TOPIC, "1");
}

async function closePendingSessionPaymentForIdle(sessionId: string) {
  const sessionRef = db.collection("sessions").doc(sessionId);
  const nowMillis = Date.now();

  const idleResolution = await db.runTransaction(async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    if (!sessionSnap.exists) {
      return null;
    }

    const session = sessionSnap.data() as SessionDoc;
    if (session.status !== "pending_payment" || !session.paymentOpenedAt) {
      return null;
    }

    const isCheckoutPendingSession = !session.startedAt && !session.resumeStatus;
    const openedAtMillis = session.paymentOpenedAt.toMillis();
    const paymentOpenedAmountPaid = typeof session.paymentOpenedAmountPaid === "number" ? session.paymentOpenedAmountPaid : 0;
    const hasNoCoinSinceOpen = session.amountPaid <= paymentOpenedAmountPaid;
    const isTimedOut = nowMillis - openedAtMillis >= PAYMENT_IDLE_TIMEOUT_MS;

    if (!isTimedOut || !hasNoCoinSinceOpen) {
      return null;
    }

    const updates: Partial<SessionDoc> = {
      paymentOpenedAt: null,
      paymentOpenedAmountPaid: session.amountPaid
    };

    if (isCheckoutPendingSession) {
      updates.status = "cancelled";
      updates.cancelledAt = currentTimestamp();
    }

    transaction.update(sessionRef, updates);

    return {
      service: session.service,
      locker: session.locker,
      source: isCheckoutPendingSession ? "checkout-payment-idle-timeout" : "retrieval-payment-idle-timeout"
    };
  });

  clearPaymentIdleTimeout(sessionId);

  if (!idleResolution) {
    return false;
  }

  await refreshLockerProjection(idleResolution.service, idleResolution.locker);
  await notifySystemRealtime(idleResolution.source, {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });

  try {
    await publishClosePaymentTransaction();
  } catch (error) {
    console.error("[payment] failed to publish idle close signal", error);
  }

  return true;
}

export async function closeCheckoutPayment(service: ServiceType, locker: number, sessionId?: string | null) {
  let targetSession: StoredSession | null = null;

  if (sessionId) {
    const candidate = await getSession(sessionId);
    if (
      candidate &&
      candidate.service === service &&
      candidate.locker === locker &&
      candidate.status === "pending_payment" &&
      !candidate.startedAt &&
      !candidate.resumeStatus
    ) {
      targetSession = candidate;
    }
  }

  if (!targetSession) {
    const pendingSnap = await db
      .collection("sessions")
      .where("machineId", "==", DEFAULT_MACHINE_ID)
      .where("service", "==", service)
      .where("locker", "==", locker)
      .where("status", "==", "pending_payment")
      .orderBy("createdAt", "desc")
      .limit(10)
      .get();

    targetSession =
      pendingSnap.docs
        .map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) }))
        .find((session) => !session.startedAt && !session.resumeStatus) || null;
  }

  if (!targetSession) {
    return {
      closed: false
    };
  }

  await db.collection("sessions").doc(targetSession.id).set(
    {
      status: "cancelled",
      cancelledAt: currentTimestamp(),
      paymentOpenedAt: null,
      paymentOpenedAmountPaid: targetSession.amountPaid
    },
    { merge: true }
  );

  clearPaymentIdleTimeout(targetSession.id);

  await refreshLockerProjection(targetSession.service, targetSession.locker);
  await notifySystemRealtime("checkout-payment-closed", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });

  try {
    await publishClosePaymentTransaction();
  } catch (error) {
    console.error("[payment] failed to publish close signal", error);
  }

  return {
    closed: true,
    sessionId: targetSession.id
  };
}

function schedulePaymentIdleTimeout(sessionId: string) {
  clearPaymentIdleTimeout(sessionId);

  const timeout = setTimeout(() => {
    paymentIdleTimeoutBySession.delete(sessionId);
    void closePendingSessionPaymentForIdle(sessionId).catch((error) => {
      console.error("[payment] idle timeout cancellation failed", error);
    });
  }, PAYMENT_IDLE_TIMEOUT_MS);

  paymentIdleTimeoutBySession.set(sessionId, timeout);
}

async function openPaymentTransactionForSession(
  session: StoredSession,
  options: {
    scheduleIdleTimeout?: boolean;
    strict?: boolean;
  } = {}
) {
  if (session.status !== "pending_payment") {
    clearPaymentIdleTimeout(session.id);
    return;
  }

  const outstandingDue = getSessionOutstandingDue(session);
  const paymentOpenedAmountPaid = Math.max(0, session.amountPaid);

  await db.collection("sessions").doc(session.id).set(
    {
      paymentOpenedAt: currentTimestamp(),
      paymentOpenedAmountPaid
    },
    { merge: true }
  );

  if (outstandingDue <= 0) {
    clearPaymentIdleTimeout(session.id);
    return;
  }

  try {
    await publishOpenPaymentTransaction(outstandingDue);
  } catch (error) {
    if (options.strict) {
      throw new Error("Unable to open payment transaction right now");
    }

    console.error("[payment] failed to publish open payment command", error);
  }

  if (options.scheduleIdleTimeout) {
    schedulePaymentIdleTimeout(session.id);
    return;
  }

  clearPaymentIdleTimeout(session.id);
}

function toLifecycleSnapshot(session: SessionDoc): SessionLifecycleSnapshot {
  return {
    service: session.service,
    serviceMode: session.serviceMode,
    status: session.status,
    amountDue: session.amountDue,
    amountPaid: session.amountPaid,
    recurringChargeAmount: session.recurringChargeAmount,
    startedAtMillis: session.startedAt?.toMillis() || null,
    readyAtMillis: session.readyAt?.toMillis() || null,
    createdAtMillis: session.createdAt.toMillis(),
    paidAtMillis: session.paidAt?.toMillis() || null,
    resumeStatus: session.resumeStatus || null
  };
}

function timestampFromMillisOrNull(value: number | null | undefined) {
  return typeof value === "number" ? Timestamp.fromMillis(value) : null;
}

async function notifyPublicRealtime(source: string, targets: RealtimeTarget[] = PUBLIC_REALTIME_TARGETS) {
  await publishRealtimeChanges([
    {
      scope: "public",
      targets,
      source
    }
  ]);
}

async function notifyAdminRealtime(source: string, targets: RealtimeTarget[] = ADMIN_ALL_TARGETS) {
  await publishRealtimeChanges([
    {
      scope: "admin",
      targets,
      source
    }
  ]);
}

async function notifySystemRealtime(
  source: string,
  {
    publicTargets = PUBLIC_REALTIME_TARGETS,
    adminTargets = ADMIN_ALL_TARGETS
  }: { publicTargets?: RealtimeTarget[]; adminTargets?: RealtimeTarget[] } = {}
) {
  await publishRealtimeChanges([
    {
      scope: "public",
      targets: publicTargets,
      source
    },
    {
      scope: "admin",
      targets: adminTargets,
      source
    }
  ]);
}

function sanitizePhone(phone: string | null | undefined) {
  if (!phone) {
    return null;
  }

  const digits = phone.replace(/\D/g, "");
  return digits || null;
}

function sanitizeAlertMessage(message: string) {
  const trimmed = message.trim().replace(/\s+/g, " ");
  if (!trimmed) {
    throw new Error("Alert message is required");
  }

  return trimmed.slice(0, ALERT_MESSAGE_MAX_LENGTH);
}

function sanitizeAdminLogValue(value: string, fallback: string) {
  const trimmed = value.trim().replace(/\s+/g, " ");
  return (trimmed || fallback).slice(0, 120);
}

function getOtpRecoveryDocId(service: ServiceType, locker: number, phone: string) {
  return `${DEFAULT_MACHINE_ID}:${service}:${locker}:${phone}`;
}

function generateOtpCode() {
  const minValue = 10 ** (OTP_CODE_LENGTH - 1);
  const maxValue = 10 ** OTP_CODE_LENGTH - 1;
  return String(Math.floor(Math.random() * (maxValue - minValue + 1)) + minValue);
}

function normalizeOtpCode(otp: string) {
  const digits = String(otp || "").replace(/\D/g, "");
  if (digits.length !== OTP_CODE_LENGTH) {
    throw new Error(`OTP must be ${OTP_CODE_LENGTH} digits`);
  }

  return digits;
}

function parseDateFilterTimestamp(value: string | undefined, endOfDay: boolean) {
  if (!value) {
    return null;
  }

  const iso = `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`;
  const parsedDate = new Date(iso);
  if (Number.isNaN(parsedDate.getTime())) {
    return null;
  }

  return Timestamp.fromDate(parsedDate);
}

function slugifyHelmetTypeId(value: string | null | undefined) {
  if (!value) {
    return DEFAULT_HELMET_TYPE_ID;
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || DEFAULT_HELMET_TYPE_ID;
}

function getHelmetTypeEntries(machine?: MachineDoc) {
  return Object.entries({
    ...HELMET_TYPE_DEFAULTS,
    ...(machine?.helmetTypes || {})
  }).map(([id, config]) => ({
    id,
    ...config
  }));
}

function getDefaultHelmetTypeId(machine?: MachineDoc): HelmetTypeId {
  const enabledType = getHelmetTypeEntries(machine).find((entry) => entry.enabled !== false);
  return enabledType?.id || DEFAULT_HELMET_TYPE_ID;
}

function normalizeHelmetType(value: string | null | undefined, machine?: MachineDoc): HelmetTypeId {
  const normalized = slugifyHelmetTypeId(value);
  const candidate = machine?.helmetTypes?.[normalized] || HELMET_TYPE_DEFAULTS[normalized];
  if (candidate?.enabled !== false) {
    return normalized;
  }

  return getDefaultHelmetTypeId(machine);
}

function getHelmetConfig(machine: MachineDoc | undefined, helmetType: HelmetTypeId) {
  const fallbackTypeId = getDefaultHelmetTypeId(machine);
  const fallbackConfig = HELMET_TYPE_DEFAULTS[helmetType] || HELMET_TYPE_DEFAULTS[fallbackTypeId];
  const selectedConfig = machine?.helmetTypes[helmetType] || machine?.helmetTypes[fallbackTypeId];

  const mergedConfig = {
    ...fallbackConfig,
    ...(selectedConfig || {})
  };

  const fallbackTotal =
    typeof mergedConfig.dryingDurationSeconds === "number" && Number.isFinite(mergedConfig.dryingDurationSeconds)
      ? Math.max(60, Math.round(mergedConfig.dryingDurationSeconds))
      : DEFAULT_CLEANING_DURATION_SECONDS;

  const fallbackStage1 = Math.max(60, Math.round(fallbackTotal / 3));
  const fallbackStage2 = Math.max(60, Math.round((fallbackTotal - fallbackStage1) / 2));
  const fallbackStage3 = Math.max(60, fallbackTotal - fallbackStage1 - fallbackStage2);

  const stage1 =
    typeof mergedConfig.dryingStage1Seconds === "number" && Number.isFinite(mergedConfig.dryingStage1Seconds)
      ? Math.max(60, Math.round(mergedConfig.dryingStage1Seconds))
      : fallbackStage1;
  const stage2 =
    typeof mergedConfig.dryingStage2Seconds === "number" && Number.isFinite(mergedConfig.dryingStage2Seconds)
      ? Math.max(60, Math.round(mergedConfig.dryingStage2Seconds))
      : fallbackStage2;
  const stage3 =
    typeof mergedConfig.dryingStage3Seconds === "number" && Number.isFinite(mergedConfig.dryingStage3Seconds)
      ? Math.max(60, Math.round(mergedConfig.dryingStage3Seconds))
      : fallbackStage3;

  return {
    ...mergedConfig,
    dryingStage1Seconds: stage1,
    dryingStage2Seconds: stage2,
    dryingStage3Seconds: stage3,
    dryingDurationSeconds: stage1 + stage2 + stage3
  };
}

function getAvailableModesForService(service: ServiceType): ServiceMode[] {
  return service === "storing" ? ["storing"] : ["cleaning", "drying"];
}

function modeRequiresHelmetType(mode: ServiceMode) {
  return mode === "cleaning" || mode === "drying";
}

function modeRequiresManualStart(mode: ServiceMode) {
  return mode === "cleaning" || mode === "drying";
}

function modeUsesCleaningHardware(mode: ServiceMode | null | undefined) {
  return mode === "cleaning" || mode === "drying";
}

function normalizeVocReadingForSession(ppm: number, session: StoredSession | null) {
  if (
    !session ||
    !session.startedAt ||
    !modeUsesCleaningHardware(session.serviceMode) ||
    (session.status !== "occupied" && session.status !== "cleaning")
  ) {
    return ppm;
  }

  const elapsedSeconds = Math.max(0, (Date.now() - session.startedAt.toMillis()) / 1000);
  if (elapsedSeconds < VOC_COOLDOWN_DELAY_SECONDS) {
    return ppm;
  }

  return Math.max(0, ppm - VOC_COOLDOWN_DROP_PPM);
}

function buildHelmetTypeOptions(machine?: MachineDoc): HelmetTypeOption[] {
  return getHelmetTypeEntries(machine)
    .filter((entry) => entry.enabled !== false)
    .map((entry) => ({
      id: entry.id,
      name: entry.name
    }));
}

function resolveModePolicy(
  machine: MachineDoc,
  service: ServiceType,
  requestedMode?: ServiceMode | null,
  requestedHelmetType?: string | null
): ModePolicy {
  const mode: ServiceMode =
    service === "storing"
      ? "storing"
      : requestedMode === "drying"
        ? "drying"
        : "cleaning";
  const requiresHelmetType = modeRequiresHelmetType(mode);
  const helmetType = requiresHelmetType ? normalizeHelmetType(requestedHelmetType, machine) : null;
  const helmetConfig = helmetType ? getHelmetConfig(machine, helmetType) : null;
  const amountDue =
    mode === "cleaning"
      ? helmetConfig?.cleaningPrice ?? machine.prices.cleaning
      : machine.prices[mode];
  const durationSeconds =
    mode === "drying"
      ? helmetConfig?.dryingDurationSeconds ?? DEFAULT_CLEANING_DURATION_SECONDS
      : mode === "cleaning"
        ? helmetConfig?.cleaningDurationSeconds ?? DEFAULT_CLEANING_DURATION_SECONDS
        : machine.storingDurationSeconds;

  return {
    mode,
    helmetType,
    amountDue,
    durationSeconds,
    requiresManualStart: modeRequiresManualStart(mode),
    requiresHelmetType
  };
}

function buildLockerFlowMetadata(machine: MachineDoc, service: ServiceType, serviceMode?: ServiceMode | null): LockerFlowMetadata {
  const availableModes = getAvailableModesForService(service);
  const resolvedMode =
    serviceMode && availableModes.includes(serviceMode)
      ? serviceMode
      : service === "storing"
        ? "storing"
        : null;

  return {
    availableModes,
    requiresManualStart: resolvedMode ? modeRequiresManualStart(resolvedMode) : service === "cleaning",
    requiresHelmetType: resolvedMode ? modeRequiresHelmetType(resolvedMode) : service === "cleaning",
    helmetTypes: buildHelmetTypeOptions(machine)
  };
}

function getSessionDurationSeconds(session: SessionDoc, machine?: MachineDoc) {
  if (session.durationSeconds > 0) {
    return session.durationSeconds;
  }

  const helmetType = normalizeHelmetType(session.helmetType);
  if (session.serviceMode === "drying") {
    return getHelmetConfig(machine, helmetType).dryingDurationSeconds;
  }

  if (session.service === "cleaning") {
    return getHelmetConfig(machine, helmetType).cleaningDurationSeconds;
  }

  return machine?.storingDurationSeconds || DEFAULT_STORING_DURATION_SECONDS;
}

function getSessionEndsAt(session: SessionDoc | null, machine?: MachineDoc) {
  if (!session?.startedAt) {
    return null;
  }

  const endsAtMillis = getSessionServiceEndsAtMillis(
    {
      startedAtMillis: session.startedAt.toMillis()
    },
    getSessionDurationSeconds(session, machine)
  );

  return endsAtMillis ? Timestamp.fromMillis(endsAtMillis) : null;
}

function getDefaultRecurringResumeStatus(session: SessionDoc): SessionStatus {
  return isStorageLifecycleSession(toLifecycleSnapshot(session)) ? "occupied" : "ready";
}

function isStorageSession(session: SessionDoc) {
  return isStorageLifecycleSession(toLifecycleSnapshot(session));
}

function getRecurringGraceSeconds(session: SessionDoc, graceSeconds?: number) {
  return getRecurringGraceSecondsFromLifecycle(toLifecycleSnapshot(session), graceSeconds ?? RETRIEVAL_GRACE_SECONDS);
}

function isRecurringResumeStatus(status: SessionStatus | null | undefined) {
  return isRecurringResumeStatusFromLifecycle(status);
}

function getRecurringResumeStatus(session: SessionDoc): SessionStatus {
  return getRecurringResumeStatusFromLifecycle(toLifecycleSnapshot(session));
}

function shouldStopCleaningHardwareOnRetrieve(session: SessionDoc) {
  if (session.service !== "cleaning" || !modeUsesCleaningHardware(session.serviceMode)) {
    return false;
  }

  if (!session.startedAt || session.readyAt) {
    return false;
  }

  const resumeStatus = getRecurringResumeStatus(session);
  return (
    session.status === "occupied" ||
    session.status === "cleaning" ||
    (session.status === "pending_payment" && resumeStatus === "occupied")
  );
}

function isSessionEligibleForRecurringCharges(session: SessionDoc) {
  if (isStorageSession(session)) {
    if (!session.startedAt) {
      return false;
    }

    return session.status === "occupied" || (session.status === "pending_payment" && getRecurringResumeStatus(session) === "occupied");
  }

  const resumeStatus = getRecurringResumeStatus(session);
  const isRetrievalFlow =
    session.status === "ready" ||
    session.status === "retrieval_open" ||
    (session.status === "pending_payment" && (resumeStatus === "ready" || resumeStatus === "retrieval_open"));

  if (isRetrievalFlow) {
    return true;
  }

  return false;
}

function getRecurringChargeAmount(session: SessionDoc) {
  const lifecycleSnapshot = toLifecycleSnapshot(session);
  if (
    typeof lifecycleSnapshot.recurringChargeAmount === "number" &&
    Number.isFinite(lifecycleSnapshot.recurringChargeAmount) &&
    lifecycleSnapshot.recurringChargeAmount > 0
  ) {
    return lifecycleSnapshot.recurringChargeAmount;
  }

  return Math.max(0, lifecycleSnapshot.amountDue);
}

function getRecurringBillingStartMillis(session: SessionDoc, durationSeconds: number) {
  return getRecurringBillingStartMillisFromLifecycle(toLifecycleSnapshot(session), durationSeconds);
}

function getRecurringOverdueCycles(session: SessionDoc, durationSeconds: number) {
  return getRecurringOverdueCyclesFromLifecycle(
    toLifecycleSnapshot(session),
    durationSeconds,
    Date.now(),
    RETRIEVAL_GRACE_SECONDS
  );
}

type SessionEndingReminderPayload = {
  phone: string;
  message: string;
};

function getSessionEndingReminderThresholdSeconds(session: Pick<SessionDoc, "service" | "serviceMode">) {
  if (session.serviceMode === "storing" || session.service === "storing") {
    return STORAGE_ENDING_REMINDER_SECONDS;
  }

  return CLEANING_ENDING_REMINDER_SECONDS;
}

function isSessionServiceRunningForReminder(session: SessionDoc) {
  if (!session.startedAt) {
    return false;
  }

  if (session.status === "occupied" || session.status === "cleaning") {
    return true;
  }

  return session.status === "pending_payment" && getRecurringResumeStatus(session) === "occupied";
}

function buildSessionEndingReminderMessage(
  session: Pick<SessionDoc, "service" | "serviceMode" | "locker">,
  remainingSeconds: number
) {
  const remainingMinutes = Math.max(1, Math.ceil(remainingSeconds / 60));
  const minuteLabel = remainingMinutes === 1 ? "minute" : "minutes";

  if (session.serviceMode === "storing" || session.service === "storing") {
    return `Helmerry: Your storage session in locker ${session.locker} will end in about ${remainingMinutes} ${minuteLabel}. Please retrieve your helmet soon.`;
  }

  if (session.serviceMode === "drying") {
    return `Helmerry: Your drying session in locker ${session.locker} will end in about ${remainingMinutes} ${minuteLabel}. Please prepare to retrieve your helmet.`;
  }

  return `Helmerry: Your cleaning session in locker ${session.locker} will end in about ${remainingMinutes} ${minuteLabel}. Please prepare to retrieve your helmet.`;
}

function getSessionEndingReminderPayload(session: StoredSession, machine: MachineDoc): SessionEndingReminderPayload | null {
  if (session.endingReminderSentAt || !isSessionServiceRunningForReminder(session)) {
    return null;
  }

  const phone = sanitizePhone(session.phone);
  if (!phone) {
    return null;
  }

  const endsAt = getSessionEndsAt(session, machine);
  if (!endsAt) {
    return null;
  }

  const remainingSeconds = Math.floor((endsAt.toMillis() - Date.now()) / 1000);
  if (remainingSeconds <= 0) {
    return null;
  }

  const thresholdSeconds = getSessionEndingReminderThresholdSeconds(session);
  if (remainingSeconds > thresholdSeconds) {
    return null;
  }

  return {
    phone,
    message: buildSessionEndingReminderMessage(session, remainingSeconds)
  };
}

async function publishSessionEndingReminderIfNeeded(session: StoredSession, machine: MachineDoc): Promise<StoredSession> {
  if (!getSessionEndingReminderPayload(session, machine)) {
    return session;
  }

  const sessionRef = db.collection("sessions").doc(session.id);
  const reservedReminder = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(sessionRef);
    if (!snap.exists) {
      return null;
    }

    const latestSession = { id: snap.id, ...(snap.data() as SessionDoc) };
    const reminderPayload = getSessionEndingReminderPayload(latestSession, machine);
    if (!reminderPayload) {
      return null;
    }

    const reminderSentAt = currentTimestamp();
    transaction.update(sessionRef, {
      endingReminderSentAt: reminderSentAt
    });

    return {
      reminderPayload,
      reminderSentAt
    };
  });

  if (!reservedReminder) {
    return session;
  }

  try {
    await publishMqttCommand(
      MESSAGE_MQTT_TOPIC,
      JSON.stringify({
        number: reservedReminder.reminderPayload.phone,
        message: reservedReminder.reminderPayload.message
      })
    );
  } catch (error) {
    await sessionRef
      .set(
        {
          endingReminderSentAt: null
        },
        { merge: true }
      )
      .catch((rollbackError) => {
        console.error("[sms] failed to rollback ending reminder marker", rollbackError);
      });
    console.error("[sms] failed to publish ending reminder", error);
    return session;
  }

  return {
    ...session,
    endingReminderSentAt: reservedReminder.reminderSentAt
  };
}

async function publishDryingStageNotificationsIfNeeded(session: StoredSession, machine: MachineDoc): Promise<StoredSession> {
  if (
    session.serviceMode !== "drying" ||
    !session.startedAt ||
    (session.status !== "occupied" && session.status !== "cleaning")
  ) {
    return session;
  }

  const phone = sanitizePhone(session.phone);
  if (!phone) {
    return session;
  }

  const helmetType = normalizeHelmetType(session.helmetType);
  const helmetConfig = getHelmetConfig(machine, helmetType);
  const startedAtMs = session.startedAt.toMillis();
  const now = Date.now();

  const stage2StartMs = startedAtMs + helmetConfig.dryingStage1Seconds * 1000;
  const stage3StartMs = stage2StartMs + helmetConfig.dryingStage2Seconds * 1000;

  type StageField = "dryingStage1NotifiedAt" | "dryingStage2NotifiedAt" | "dryingStage3NotifiedAt";

  const stages: Array<{
    field: StageField;
    startMs: number;
    message: string;
  }> = [
    {
      field: "dryingStage1NotifiedAt",
      startMs: startedAtMs,
      message: `Helmerry: Drying Stage 1 of 3 has started for your helmet in Locker ${session.locker}. We will notify you as each stage progresses.`
    },
    {
      field: "dryingStage2NotifiedAt",
      startMs: stage2StartMs,
      message: `Helmerry: Drying Stage 2 of 3 is now running for your helmet in Locker ${session.locker}.`
    },
    {
      field: "dryingStage3NotifiedAt",
      startMs: stage3StartMs,
      message: `Helmerry: Drying Stage 3 of 3 (final stage) is now running for your helmet in Locker ${session.locker}. It will be ready for retrieval soon.`
    }
  ];

  let currentSession = session;

  for (const stage of stages) {
    if (currentSession[stage.field] || now < stage.startMs) {
      continue;
    }

    const sessionRef = db.collection("sessions").doc(currentSession.id);
    const notifiedAt = await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(sessionRef);
      if (!snap.exists) return null;

      const latest = { id: snap.id, ...(snap.data() as SessionDoc) };
      if (latest[stage.field]) return null;

      const ts = currentTimestamp();
      transaction.update(sessionRef, { [stage.field]: ts });
      return ts;
    });

    if (!notifiedAt) continue;

    try {
      await publishMqttCommand(MESSAGE_MQTT_TOPIC, JSON.stringify({ number: phone, message: stage.message }));
    } catch (error) {
      await sessionRef.set({ [stage.field]: null }, { merge: true }).catch((rollbackError) => {
        console.error(`[sms] failed to rollback drying stage notification marker (${stage.field})`, rollbackError);
      });
      console.error(`[sms] failed to publish drying stage notification (${stage.field})`, error);
      continue;
    }

    currentSession = { ...currentSession, [stage.field]: notifiedAt };
  }

  return currentSession;
}

async function applyRecurringChargesToSession(session: StoredSession | null, machine?: MachineDoc): Promise<StoredSession | null> {
  if (!session) {
    return session;
  }

  const resolvedMachine = machine || (await getMachineDoc());
  const normalized = normalizeSessionLifecycle(toLifecycleSnapshot(session), {
    durationSeconds: Math.max(60, getSessionDurationSeconds(session, resolvedMachine)),
    nowMillis: Date.now(),
    retrievalGraceSeconds: resolvedMachine.retrievalGraceSeconds ?? RETRIEVAL_GRACE_SECONDS,
    overdueChargeCapPhp: resolvedMachine.overdueChargeCapPhp,
    overdueChargePerCyclePhp: resolvedMachine.overdueChargePerCyclePhp
  });

  if (!normalized.changed) {
    const afterReminder = await publishSessionEndingReminderIfNeeded(session, resolvedMachine);
    return publishDryingStageNotificationsIfNeeded(afterReminder, resolvedMachine);
  }

  const updates: Partial<SessionDoc> = {};
  const nextSession: StoredSession = {
    ...session
  };

  if ("status" in normalized.updates && normalized.updates.status) {
    updates.status = normalized.updates.status;
    nextSession.status = normalized.updates.status;
  }

  if ("amountDue" in normalized.updates && typeof normalized.updates.amountDue === "number") {
    updates.amountDue = normalized.updates.amountDue;
    nextSession.amountDue = normalized.updates.amountDue;
  }

  if ("recurringChargeAmount" in normalized.updates && typeof normalized.updates.recurringChargeAmount === "number") {
    updates.recurringChargeAmount = normalized.updates.recurringChargeAmount;
    nextSession.recurringChargeAmount = normalized.updates.recurringChargeAmount;
  }

  if ("resumeStatus" in normalized.updates) {
    updates.resumeStatus = normalized.updates.resumeStatus ?? null;
    nextSession.resumeStatus = normalized.updates.resumeStatus ?? null;
  }

  if ("readyAtMillis" in normalized.updates && typeof normalized.updates.readyAtMillis === "number") {
    const readyAt = Timestamp.fromMillis(normalized.updates.readyAtMillis);
    updates.readyAt = readyAt;
    nextSession.readyAt = readyAt;
  }

  if (Object.keys(updates).length > 0) {
    await db.collection("sessions").doc(session.id).update(updates);
  }

  const afterReminder = await publishSessionEndingReminderIfNeeded(nextSession, resolvedMachine);
  return publishDryingStageNotificationsIfNeeded(afterReminder, resolvedMachine);
}

function toIsoString(timestamp: FirebaseFirestore.Timestamp | null | undefined) {
  return timestamp ? timestamp.toDate().toISOString() : null;
}

function getRemainingSeconds(session: SessionDoc | null, _locker?: LockerDoc | null, machine?: MachineDoc) {
  if (!session || !session.startedAt || (session.status !== "occupied" && session.status !== "cleaning")) {
    return 0;
  }

  const elapsed = Math.max(0, Math.floor((Date.now() - session.startedAt.toMillis()) / 1000));
  return Math.max(0, getSessionDurationSeconds(session, machine) - elapsed);
}

function formatRemainingTime(seconds: number) {
  if (seconds <= 0) {
    return null;
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  return [hours, minutes, remainingSeconds].map((value) => String(value).padStart(2, "0")).join(":");
}

function getSlotTimingView(session: SessionDoc | null, machine?: MachineDoc) {
  if (!session) {
    return {
      remainingTime: null,
      endsAt: null as FirebaseFirestore.Timestamp | null
    };
  }

  const durationSeconds = Math.max(60, getSessionDurationSeconds(session, machine));
  const serviceEndsAt = getSessionEndsAt(session, machine);
  const serviceEndsMillis = serviceEndsAt?.toMillis() || null;
  const nowMillis = Date.now();
  const resumeStatus = getRecurringResumeStatus(session);
  const isActiveServiceStatus = session.status === "cleaning" || session.status === "occupied";
  const isPendingPaymentRunning = session.status === "pending_payment" && resumeStatus === "occupied";

  if (isActiveServiceStatus && serviceEndsMillis) {
    const remainingSeconds = Math.max(0, Math.floor((serviceEndsMillis - nowMillis) / 1000));
    return {
      remainingTime: remainingSeconds > 0 ? formatRemainingTime(remainingSeconds) : "00:00:00",
      endsAt: serviceEndsAt
    };
  }

  if (isPendingPaymentRunning && serviceEndsMillis && nowMillis < serviceEndsMillis) {
    return {
      remainingTime: formatRemainingTime(Math.floor((serviceEndsMillis - nowMillis) / 1000)),
      endsAt: serviceEndsAt
    };
  }

  const billingStartMillis = getRecurringBillingStartMillis(session, durationSeconds);
  if (!billingStartMillis) {
    const remainingSeconds = getRemainingSeconds(session, null, machine);
    return {
      remainingTime: formatRemainingTime(remainingSeconds),
      endsAt: serviceEndsAt
    };
  }

  const graceEndsMillis = billingStartMillis + getRecurringGraceSeconds(session, machine?.retrievalGraceSeconds) * 1000;
  if (nowMillis <= graceEndsMillis) {
    return {
      remainingTime: formatRemainingTime(Math.floor((graceEndsMillis - nowMillis) / 1000)),
      endsAt: Timestamp.fromMillis(graceEndsMillis)
    };
  }

  return {
    remainingTime: formatRemainingTime(Math.floor((nowMillis - graceEndsMillis) / 1000)),
    endsAt: null as FirebaseFirestore.Timestamp | null
  };
}

function mapSessionStatusToTransactionStatus(status: SessionStatus) {
  if (status === "completed") {
    return "completed";
  }
  if (status === "cancelled") {
    return "cancelled";
  }
  return "active";
}

async function getMachineDoc() {
  const snap = await db.collection("machines").doc(DEFAULT_MACHINE_ID).get();
  const machine = snap.exists ? (snap.data() as Partial<MachineDoc>) : null;
  const rawHelmetTypes = machine?.helmetTypes || {};
  const helmetTypeIds = Array.from(new Set([...Object.keys(HELMET_TYPE_DEFAULTS), ...Object.keys(rawHelmetTypes)]));
  const helmetTypes = Object.fromEntries(
    helmetTypeIds.map((helmetTypeId) => [
      helmetTypeId,
      {
        ...(HELMET_TYPE_DEFAULTS[helmetTypeId] || HELMET_TYPE_DEFAULTS[DEFAULT_HELMET_TYPE_ID]),
        ...(rawHelmetTypes[helmetTypeId] || {})
      }
    ])
  ) as MachineDoc["helmetTypes"];

  return {
    prices: {
      ...DEFAULT_PRICES,
      ...(machine?.prices || {})
    } as Record<PricingService, number>,
    helmetTypes,
    storingDurationSeconds:
      typeof machine?.storingDurationSeconds === "number" && Number.isFinite(machine.storingDurationSeconds)
        ? machine.storingDurationSeconds
        : DEFAULT_STORING_DURATION_SECONDS,
    overdueChargeCapPhp:
      typeof machine?.overdueChargeCapPhp === "number" && Number.isFinite(machine.overdueChargeCapPhp)
        ? Math.max(0, machine.overdueChargeCapPhp)
        : DEFAULT_OVERDUE_CHARGE_CAP_PHP,
    overdueChargePerCyclePhp:
      typeof machine?.overdueChargePerCyclePhp === "number" && Number.isFinite(machine.overdueChargePerCyclePhp) && machine.overdueChargePerCyclePhp > 0
        ? machine.overdueChargePerCyclePhp
        : undefined,
    retrievalGraceSeconds:
      typeof machine?.retrievalGraceSeconds === "number" && Number.isFinite(machine.retrievalGraceSeconds)
        ? Math.max(0, machine.retrievalGraceSeconds)
        : RETRIEVAL_GRACE_SECONDS,
    transactionLogRetentionDays:
      typeof machine?.transactionLogRetentionDays === "number" && Number.isFinite(machine.transactionLogRetentionDays)
        ? Math.max(0, Math.round(machine.transactionLogRetentionDays))
        : DEFAULT_TRANSACTION_LOG_RETENTION_DAYS,
    wifi: machine?.wifi ?? true,
    water: typeof machine?.water === "number" ? (machine.water > 0 ? 1 : 0) : 1,
    lastMachineTelemetryAt: machine?.lastMachineTelemetryAt || null,
    updatedAt: machine?.updatedAt || Timestamp.now(),
    contactName: machine?.contactName || "System Administrator",
    contactPhone: machine?.contactPhone || "09123456789",
    firmwareVersion: machine?.firmwareVersion || "v1.0.0",
    hardwareId: machine?.hardwareId || "HELMERRY-ESP32-001",
    feedbackFormEnabled: typeof machine?.feedbackFormEnabled === "boolean" ? machine.feedbackFormEnabled : true,
    feedbackFormUrl:
      typeof machine?.feedbackFormUrl === "string"
        ? machine.feedbackFormUrl
        : typeof machine?.feedbackQrImageUrl === "string"
          ? machine.feedbackQrImageUrl
          : null,
    feedbackQrImageUrl:
      typeof machine?.feedbackQrImageUrl === "string"
        ? machine.feedbackQrImageUrl
        : typeof machine?.feedbackFormUrl === "string"
          ? machine.feedbackFormUrl
          : null
  };
}

async function getLockerDoc(service: ServiceType, locker: number) {
  const snap = await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).get();
  return snap.exists ? (snap.data() as LockerDoc) : null;
}

async function getSession(sessionId: string): Promise<StoredSession | null> {
  const snap = await db.collection("sessions").doc(sessionId).get();
  return snap.exists ? ({ id: snap.id, ...(snap.data() as SessionDoc) }) : null;
}

async function getOtpRecovery(service: ServiceType, locker: number, phone: string): Promise<StoredOtpRecovery | null> {
  const recoveryId = getOtpRecoveryDocId(service, locker, phone);
  const snap = await db.collection(OTP_RECOVERY_COLLECTION).doc(recoveryId).get();
  if (!snap.exists) {
    return null;
  }

  return {
    id: snap.id,
    ...(snap.data() as OtpRecoveryDoc)
  };
}

async function getSessionsByIds(sessionIds: string[]) {
  const uniqueIds = [...new Set(sessionIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return new Map<string, SessionDoc>();
  }

  const sessions = await Promise.all(uniqueIds.map((sessionId) => getSession(sessionId)));
  const resolvedSessions = await Promise.all(
    sessions
      .filter((session): session is NonNullable<typeof session> => !!session)
      .map((session) => applyRecurringChargesToSession(session))
  );

  return new Map<string, StoredSession>(
    resolvedSessions
      .filter((session): session is NonNullable<typeof session> => !!session)
      .map((session) => [session.id, session])
  );
}

async function getActiveSessionsByLocker() {
  const snap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "in", ACTIVE_SESSION_STATUSES)
    .get();

  const rawSessions = snap.docs.map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) }));
  const sessions = (await Promise.all(rawSessions.map((session) => applyRecurringChargesToSession(session))))
    .filter((session): session is StoredSession => !!session && ACTIVE_SESSION_STATUSES.includes(session.status))
    .sort((left, right) => (right.createdAt?.toMillis?.() || 0) - (left.createdAt?.toMillis?.() || 0));

  const byLocker = new Map<string, StoredSession>();
  for (const session of sessions) {
    const key = `${session.service}:${session.locker}`;
    if (!byLocker.has(key)) {
      byLocker.set(key, session);
    }
  }

  return byLocker;
}

async function getActiveSessionForLocker(service: ServiceType, locker: number): Promise<StoredSession | null> {
  const snap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("service", "==", service)
    .where("locker", "==", locker)
    .where("status", "in", ACTIVE_SESSION_STATUSES)
    .orderBy("createdAt", "desc")
    .limit(1)
    .get();

  if (snap.empty) {
    return null;
  }

  const doc = snap.docs[0];
  const resolvedSession = await applyRecurringChargesToSession({ id: doc.id, ...(doc.data() as SessionDoc) });
  if (!resolvedSession || !ACTIVE_SESSION_STATUSES.includes(resolvedSession.status)) {
    return null;
  }

  return resolvedSession;
}

function getCheckoutSessionPriority(session: SessionDoc) {
  if (
    session.status === "occupied" ||
    session.status === "cleaning" ||
    session.status === "ready" ||
    session.status === "retrieval_open"
  ) {
    return 40;
  }

  if (session.status === "pending_payment" && (session.resumeStatus || session.startedAt || session.readyAt)) {
    return 35;
  }

  if (session.status === "awaiting_start") {
    return 30;
  }

  if (session.status === "pending_payment") {
    return 10;
  }

  return 0;
}

function getSessionCreatedAtMillis(session: SessionDoc) {
  return session.createdAt?.toMillis?.() || 0;
}

function compareSessionCandidates(left: StoredSession, right: StoredSession, getPriority: (session: SessionDoc) => number) {
  const leftPriority = getPriority(left);
  const rightPriority = getPriority(right);
  if (leftPriority !== rightPriority) {
    return rightPriority - leftPriority;
  }

  const leftCreatedAt = getSessionCreatedAtMillis(left);
  const rightCreatedAt = getSessionCreatedAtMillis(right);
  if (leftCreatedAt !== rightCreatedAt) {
    return rightCreatedAt - leftCreatedAt;
  }

  return right.id.localeCompare(left.id);
}

function pickPreferredCheckoutSession(sessions: StoredSession[]) {
  if (sessions.length === 0) {
    return null;
  }

  const sorted = [...sessions].sort((left, right) => compareSessionCandidates(left, right, getCheckoutSessionPriority));
  return sorted[0] || null;
}

async function getLatestCheckoutSessionForLocker(service: ServiceType, locker: number): Promise<StoredSession | null> {
  const sessions = await getCheckoutSessionsForLocker(service, locker);
  return pickPreferredCheckoutSession(sessions);
}

async function getCheckoutSessionsForLocker(service: ServiceType, locker: number): Promise<StoredSession[]> {
  const snap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("service", "==", service)
    .where("locker", "==", locker)
    .where("status", "in", CHECKOUT_SESSION_STATUSES)
    .orderBy("createdAt", "desc")
    .limit(25)
    .get();

  if (snap.empty) {
    return [];
  }

  const resolvedSessions = (await Promise.all(
    snap.docs.map((doc) => applyRecurringChargesToSession({ id: doc.id, ...(doc.data() as SessionDoc) }))
  )).filter((session): session is StoredSession => !!session);

  return resolvedSessions;
}

function prioritizeSessionCandidatesById(candidates: StoredSession[], preferredSessionId?: string | null) {
  if (!preferredSessionId) {
    return candidates;
  }

  const prioritizedCandidate = candidates.find((candidate) => candidate.id === preferredSessionId);
  if (!prioritizedCandidate) {
    return candidates;
  }

  return [prioritizedCandidate, ...candidates.filter((candidate) => candidate.id !== preferredSessionId)];
}

async function resolveUnlockSessionForLocker(
  service: ServiceType,
  locker: number,
  pin: string,
  phone?: string | null,
  preferredSessionId?: string | null
) {
  const sessions = await getCheckoutSessionsForLocker(service, locker);
  if (sessions.length === 0) {
    return null;
  }

  const preferred = sessions.find((candidate) => candidate.id === preferredSessionId) || pickPreferredCheckoutSession(sessions);
  const sanitizedPhone = sanitizePhone(phone);
  const phoneScopedCandidates = sanitizedPhone ? sessions.filter((candidate) => candidate.phone === sanitizedPhone) : sessions;
  const prioritizedCandidates = prioritizeSessionCandidatesById(
    [...(phoneScopedCandidates.length > 0 ? phoneScopedCandidates : sessions)].sort((left, right) =>
      compareSessionCandidates(left, right, getCheckoutSessionPriority)
    ),
    preferredSessionId
  );

  for (const candidate of prioritizedCandidates) {
    if (await doesPinMatchSession(candidate, pin)) {
      return candidate;
    }
  }

  return preferred;
}

function canProjectLockerSession(session: StoredSession | null) {
  if (!session) {
    return false;
  }

  if (ACTIVE_SESSION_STATUSES.includes(session.status)) {
    return true;
  }

  return session.status === "pending_payment" && !!(session.startedAt || session.readyAt) && !!session.resumeStatus;
}

async function getSessionForLockerProjection(service: ServiceType, locker: number): Promise<StoredSession | null> {
  const session = await getLatestCheckoutSessionForLocker(service, locker);
  return canProjectLockerSession(session) ? session : null;
}

async function syncRecurringChargesForOverdueSessions() {
  await getActiveSessionsByLocker();

  const pendingSnap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "==", "pending_payment")
    .get();

  const billablePendingSessions = pendingSnap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) }))
    .filter((session) => !!(session.startedAt || session.readyAt) && !!session.resumeStatus);

  await Promise.all(billablePendingSessions.map((session) => applyRecurringChargesToSession(session)));
}

async function cleanupStalePendingSessions() {
  const snap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "==", "pending_payment")
    .orderBy("createdAt", "asc")
    .get();

  const pendingSessionIds = snap.docs.map((doc) => doc.id);

  for (const sessionId of pendingSessionIds) {
    await closePendingSessionPaymentForIdle(sessionId);
  }
}

async function resolvePendingCheckoutForLocker(service: ServiceType, locker: number) {
  const snap = await db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "==", "pending_payment")
    .orderBy("createdAt", "desc")
    .get();

  if (snap.empty) {
    return {
      currentPending: null,
      cancelledCount: 0
    };
  }

  const pendingSessions = snap.docs.map((doc) => ({
    id: doc.id,
    ref: doc.ref,
    session: doc.data() as SessionDoc
  }));
  const checkoutPendingSessions = pendingSessions.filter((entry) => !entry.session.startedAt && !entry.session.resumeStatus);
  const currentPending = checkoutPendingSessions.find((entry) => entry.session.service === service && entry.session.locker === locker) || null;
  const sessionsToCancel = checkoutPendingSessions.filter((entry) => entry.id !== currentPending?.id);

  if (sessionsToCancel.length > 0) {
    const batch = db.batch();
    const cancelledAt = currentTimestamp();
    for (const entry of sessionsToCancel) {
      batch.update(entry.ref, {
        status: "cancelled",
        cancelledAt,
        paymentOpenedAt: null,
        paymentOpenedAmountPaid: entry.session.amountPaid
      });
      clearPaymentIdleTimeout(entry.id);
    }
    await batch.commit();
    await refreshPublicKioskViews(sessionsToCancel.map((entry) => ({ service: entry.session.service, locker: entry.session.locker })));
  }

  return {
    currentPending,
    cancelledCount: sessionsToCancel.length
  };
}

function getActiveUnlockFailureCount(session: SessionDoc) {
  if (!session.lastFailedUnlockAt) {
    return session.failedUnlockAttempts || 0;
  }

  const elapsedMs = Date.now() - session.lastFailedUnlockAt.toMillis();
  if (elapsedMs > UNLOCK_LOCKOUT_MINUTES * 60 * 1000) {
    return 0;
  }

  return session.failedUnlockAttempts || 0;
}

function isUnlockLocked(session: SessionDoc) {
  return !!session.lockedUntil && session.lockedUntil.toMillis() > Date.now();
}

function getPinCandidates(pin: string) {
  const rawPin = String(pin || "");
  const trimmedPin = rawPin.trim();
  return trimmedPin === rawPin ? [rawPin] : [rawPin, trimmedPin];
}

function isBcryptHash(value: string) {
  return /^\$2[abxy]\$\d{2}\$/.test(value);
}

async function doesCodeMatchHash(storedHash: string | null | undefined, code: string) {
  if (!storedHash) {
    return false;
  }

  if (storedHash === code) {
    return true;
  }

  if (!isBcryptHash(storedHash)) {
    return false;
  }

  try {
    return await bcrypt.compare(code, storedHash);
  } catch {
    return false;
  }
}

async function doesPinMatchSession(session: Pick<SessionDoc, "pinHash">, pin: string) {
  if (!session.pinHash) {
    return false;
  }

  for (const candidatePin of getPinCandidates(pin)) {
    if (await doesCodeMatchHash(session.pinHash, candidatePin)) {
      return true;
    }
  }

  return false;
}

function mapServiceModeToLabel(mode: ServiceMode | null | undefined) {
  if (mode === "drying") {
    return "Drying";
  }

  if (mode === "cleaning") {
    return "Cleaning";
  }

  if (mode === "storing") {
    return "Storage";
  }

  return null;
}

function mapServiceModeToDeviceStartType(mode: ServiceMode | null | undefined) {
  if (mode === "drying") {
    return "drying";
  }

  if (mode === "storing") {
    return "storing";
  }

  return "cleaning";
}

function mapLockerToClient(locker: LockerDoc, session: SessionDoc | null, machine?: MachineDoc) {
  const layout = getLockerLayoutByService(locker.service, locker.locker);
  const timingView = getSlotTimingView(session, machine);
  const durationSeconds = session ? getSessionDurationSeconds(session, machine) : null;
  const hasActiveSession = !!session && ACTIVE_SESSION_STATUSES.includes(session.status);
  const hasOverduePendingSession =
    !!session &&
    session.status === "pending_payment" &&
    Boolean(session.startedAt || session.readyAt || session.resumeStatus);
  const occupied = hasActiveSession || hasOverduePendingSession;

  return {
    id: layout?.id || locker.locker,
    service: locker.service,
    locker: locker.locker,
    status: occupied ? "Occupied" : "Unoccupied",
    type: layout?.type || (locker.service === "cleaning" ? "Cleaning" : "Storage"),
    mode: mapServiceModeToLabel(session?.serviceMode || locker.mode),
    temperature: locker.temperature,
    humidity: locker.humidity,
    vocLevel: locker.gas,
    uvLevel: locker.uv,
    fuseTripped: locker.fuse,
    remainingTime: timingView.remainingTime,
    startedAt: toIsoString(session?.startedAt || session?.readyAt || null),
    durationSeconds,
    endsAt: toIsoString(timingView.endsAt),
    helmetType: session?.helmetType || null,
    hasLoad: locker.helmet,
    isDoorClosed: locker.door,
    phoneNumber: session?.phone || null,
    enabled: locker.enabled,
    occupied,
    sessionStatus: session?.status || null,
    lastTelemetryAt: toIsoString(locker.lastTelemetryAt || null),
    updatedAt: toIsoString(locker.updatedAt)
  };
}

type LockerClientView = ReturnType<typeof mapLockerToClient>;

type LockerDetailView = {
  locker: LockerClientView;
  amountDue: number;
  amountPaid: number;
  outstandingDue: number;
  sessionId: string | null;
  sessionStatus: SessionStatus | null;
  serviceMode: ServiceMode | null;
  service: ServiceType;
  servicePrices: Record<string, number>;
  feedbackForm: {
    enabled: boolean;
    qrImageUrl: string | null;
  };
} & LockerFlowMetadata;

function buildLockerDetailView(machine: MachineDoc, lockerDoc: LockerDoc, session: StoredSession | null): LockerDetailView {
  const pendingOrActiveSession = session && CHECKOUT_SESSION_STATUSES.includes(session.status) ? session : null;
  const amountDue = pendingOrActiveSession?.amountDue || machine.prices[lockerDoc.service];
  const amountPaid = pendingOrActiveSession?.status === "pending_payment" ? pendingOrActiveSession.amountPaid : pendingOrActiveSession?.amountPaid || 0;
  const flowMetadata = buildLockerFlowMetadata(machine, lockerDoc.service, pendingOrActiveSession?.serviceMode || null);

  return {
    locker: mapLockerToClient(lockerDoc, pendingOrActiveSession, machine),
    amountDue,
    amountPaid,
    outstandingDue: Math.max(0, amountDue - amountPaid),
    sessionId: pendingOrActiveSession?.id || null,
    sessionStatus: pendingOrActiveSession?.status || null,
    serviceMode:
      pendingOrActiveSession?.serviceMode ||
      (pendingOrActiveSession?.service === "storing" ? "storing" : pendingOrActiveSession ? "cleaning" : null),
    service: lockerDoc.service,
    servicePrices: { ...machine.prices },
    feedbackForm: {
      enabled: machine.feedbackFormEnabled !== false,
      qrImageUrl: machine.feedbackFormUrl || machine.feedbackQrImageUrl || null
    },
    ...flowMetadata
  };
}

function buildPublicKioskView(detail: LockerDetailView): PublicKioskViewDoc {
  const startedAt = detail.locker.startedAt ? Timestamp.fromDate(new Date(detail.locker.startedAt)) : null;
  const endsAt = detail.locker.endsAt ? Timestamp.fromDate(new Date(detail.locker.endsAt)) : null;

  return {
    slotId: detail.locker.id,
    service: detail.service,
    locker: detail.locker.locker || detail.locker.id,
    status: detail.locker.status === "Occupied" ? "Occupied" : "Unoccupied",
    type: detail.locker.type === "Cleaning" ? "Cleaning" : "Storage",
    mode:
      detail.locker.mode === "Cleaning" || detail.locker.mode === "Drying" || detail.locker.mode === "Storage"
        ? detail.locker.mode
        : null,
    enabled: detail.locker.enabled,
    occupied: detail.locker.occupied,
    sessionId: detail.sessionId,
    sessionStatus: detail.sessionStatus,
    serviceMode: detail.serviceMode,
    amountDue: detail.amountDue,
    amountPaid: detail.amountPaid,
    outstandingDue: detail.outstandingDue,
    helmetType: detail.locker.helmetType,
    hasLoad: detail.locker.hasLoad,
    isDoorClosed: detail.locker.isDoorClosed,
    temperature: detail.locker.temperature,
    humidity: detail.locker.humidity,
    vocLevel: detail.locker.vocLevel,
    uvLevel: detail.locker.uvLevel,
    fuseTripped: detail.locker.fuseTripped,
    lastTelemetryAt: detail.locker.lastTelemetryAt ? Timestamp.fromDate(new Date(detail.locker.lastTelemetryAt)) : null,
    remainingTime: detail.locker.remainingTime,
    startedAt,
    durationSeconds: detail.locker.durationSeconds,
    endsAt,
    availableModes: detail.availableModes,
    requiresManualStart: detail.requiresManualStart,
    requiresHelmetType: detail.requiresHelmetType,
    helmetTypes: detail.helmetTypes,
    feedbackFormEnabled: detail.feedbackForm.enabled,
    feedbackQrImageUrl: detail.feedbackForm.qrImageUrl,
    updatedAt: currentTimestamp()
  };
}

async function refreshPublicKioskView(service: ServiceType, locker: number) {
  const machine = await getMachineDoc();
  const lockerDoc = await getLockerDoc(service, locker);
  if (!lockerDoc) {
    return;
  }

  const session = await getLatestCheckoutSessionForLocker(service, locker);
  const detail = buildLockerDetailView(machine, lockerDoc, session);
  await db.collection(PUBLIC_KIOSK_VIEWS_COLLECTION).doc(String(detail.locker.id)).set(buildPublicKioskView(detail), { merge: true });
}

async function refreshPublicKioskViews(
  lockerRefs: Array<{ service: ServiceType; locker: number }>
) {
  const uniqueLockers = Array.from(new Map(lockerRefs.map((entry) => [`${entry.service}:${entry.locker}`, entry])).values());
  await Promise.all(uniqueLockers.map((entry) => refreshPublicKioskView(entry.service, entry.locker)));
}

function mapSessionToTransaction(id: string, session: SessionDoc) {
  const toRoundedAverage = (values: number[]) => {
    if (values.length === 0) {
      return null;
    }

    const sum = values.reduce((accumulator, value) => accumulator + value, 0);
    return Math.round((sum / values.length) * 100) / 100;
  };

  const getCleaningVocAverages = () => {
    if (!modeUsesCleaningHardware(session.serviceMode)) {
      return { before: null as number | null, after: null as number | null };
    }

    const samples = (session.vocSamples || [])
      .map((sample) => ({
        at: sample.at?.toMillis?.() || 0,
        ppm: sample.ppm
      }))
      .filter((sample) => sample.at > 0 && typeof sample.ppm === "number" && Number.isFinite(sample.ppm));

    if (samples.length === 0) {
      return { before: null as number | null, after: null as number | null };
    }

    const startedAtMillis = session.startedAt?.toMillis?.() || session.readyAt?.toMillis?.() || session.createdAt.toMillis();
    const completedAtMillis = session.completedAt?.toMillis?.() || session.cancelledAt?.toMillis?.() || session.createdAt.toMillis();

    const beforeWindowEnd = startedAtMillis + 30 * 1000;
    const afterWindowStart = completedAtMillis - 30 * 1000;

    const beforeValues = samples
      .filter((sample) => sample.at >= startedAtMillis && sample.at <= beforeWindowEnd)
      .map((sample) => sample.ppm);
    const afterValues = samples
      .filter((sample) => sample.at >= afterWindowStart && sample.at <= completedAtMillis)
      .map((sample) => sample.ppm);

    return {
      before: toRoundedAverage(beforeValues),
      after: toRoundedAverage(afterValues)
    };
  };

  const layout = getLockerLayoutByService(session.service, session.locker);
  const transactionTimestamp = session.completedAt || session.createdAt;
  const cleaningVocAverages = getCleaningVocAverages();

  return {
    id,
    lockerId: layout?.id || session.locker,
    mode: mapServiceModeToLabel(session.serviceMode),
    amount: session.amountPaid,
    phoneNumber: session.phone || "N/A",
    timestamp: transactionTimestamp.toDate().toISOString(),
    status: mapSessionStatusToTransactionStatus(session.status),
    vocAverageBeforePpm: cleaningVocAverages.before,
    vocAverageAfterPpm: cleaningVocAverages.after
  };
}

function mapFaultToClient(id: string, fault: FaultDoc) {
  const layout = getLockerLayoutByService(fault.service, fault.locker);
  return {
    id,
    type: fault.type,
    description: fault.message,
    timestamp: fault.createdAt.toDate().toISOString(),
    acknowledged: fault.acknowledged,
    lockerId: layout?.id || fault.locker
  };
}

function mapAlertToClient(id: string, alert: AlertDoc) {
  const layout = alert.service && alert.locker ? getLockerLayoutByService(alert.service, alert.locker) : null;
  return {
    id,
    phoneNumber: alert.phone || "N/A",
    lockerId: layout?.id,
    category: alert.category || "general",
    message: alert.message,
    timestamp: alert.createdAt.toDate().toISOString(),
    status: alert.status
  };
}

function mapSecurityEventToClient(id: string, event: SecurityEventDoc) {
  const layout = event.service && event.locker ? getLockerLayoutByService(event.service, event.locker) : null;
  return {
    id,
    type: event.type,
    phoneNumber: event.phone || "N/A",
    lockerId: layout?.id,
    timestamp: event.createdAt.toDate().toISOString(),
    details: event.type === "otp_request" ? "PIN recovery requested" : "Incorrect PIN entered"
  };
}

function mapAdminLogToClient(id: string, log: AdminLogDoc) {
  return {
    id,
    adminUser: log.adminUid,
    action: log.action,
    timestamp: log.createdAt.toDate().toISOString(),
    sessionDetails: log.target
  };
}

function buildDiagnostics(lockers: Array<{ locker: LockerDoc; session: SessionDoc | null }>, machine: MachineDoc) {
  return lockers.map(({ locker, session }) => {
    const layout = getLockerLayoutByService(locker.service, locker.locker);
    const hasTelemetry = !!locker.lastTelemetryAt;
    const hardwareActive = Boolean(
      session &&
      modeUsesCleaningHardware(session.serviceMode) &&
      session.startedAt &&
      (session.status === "occupied" || session.status === "cleaning")
    );
    return {
      lockerId: layout?.id || locker.locker,
      sht31Temp: hasTelemetry ? locker.temperature : null,
      sht31Humidity: hasTelemetry ? locker.humidity : null,
      mq135Reading: hasTelemetry ? locker.gas : null,
      loadCellStatus: "OK",
      loadCellValue: locker.helmet ? 1500 : 0,
      doorSwitch: locker.door ? "Closed" : "Open",
      thermalFuse: hasTelemetry ? (locker.fuse ? "Blown" : "OK") : null,
      uvcState: hasTelemetry && locker.service === "cleaning" && hardwareActive ? "ON" : "OFF",
      gsmStatus: machine.wifi ? "Connected" : "Fault",
      lastServerComm: (locker.lastTelemetryAt || locker.updatedAt).toDate().toISOString()
    };
  });
}

function buildConsumables(lockers: Array<{ locker: LockerDoc; session: SessionDoc | null }>, machine: MachineDoc) {
  const cleaningLockers = lockers.filter(({ locker }) => locker.service === "cleaning");
  return [
    {
      name: "Water Level",
      current: machine.water,
      max: 100,
      unit: "%",
      warning: machine.water <= 20
    },
    ...cleaningLockers.map(({ locker }) => {
      const layout = getLockerLayoutByService(locker.service, locker.locker);
      return {
        name: `UV-C Module (Chamber ${layout?.id || locker.locker})`,
        current: locker.uv,
        max: 100,
        unit: "%",
        warning: locker.uv <= 20
      };
    })
  ];
}

async function refreshLockerProjection(service: ServiceType, locker: number) {
  const session = await getSessionForLockerProjection(service, locker);
  const lockerRef = db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker));
  const lockerDoc = await getLockerDoc(service, locker);

  if (!lockerDoc) {
    return;
  }

  await lockerRef.set(
    {
      occupied: !!session,
      currentSessionId: session?.id || null,
      mode: session?.serviceMode || null,
      remainingSeconds: getRemainingSeconds(session, lockerDoc),
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await refreshPublicKioskView(service, locker);
}

async function createSecurityEvent(event: Omit<SecurityEventDoc, "createdAt">) {
  await db.collection("security_events").add({
    ...event,
    createdAt: currentTimestamp()
  } satisfies SecurityEventDoc);
  await notifyAdminRealtime("security-event", ADMIN_SECURITY_TARGETS);
}

async function createFault(fault: Omit<FaultDoc, "acknowledged" | "createdAt">) {
  await db.collection("faults").add({
    ...fault,
    acknowledged: false,
    createdAt: currentTimestamp()
  } satisfies FaultDoc);
  await notifyAdminRealtime("fault-created", ADMIN_FAULT_TARGETS);
}

async function upsertUserSummary(phone: string | null) {
  if (!phone) {
    return;
  }

  const sessionsSnap = await db.collection("sessions").where("phone", "==", phone).orderBy("createdAt", "desc").get();
  const alertsSnap = await db.collection("alerts").where("phone", "==", phone).get();

  const sessions = sessionsSnap.docs.map((doc) => doc.data() as SessionDoc);
  const activeSession = sessions.find((session) => ACTIVE_SESSION_STATUSES.includes(session.status));
  const completedSessions = sessions.filter((session) => session.status === "completed");
  const lastCompletedSession = completedSessions.sort((left, right) => (right.completedAt?.toMillis() || 0) - (left.completedAt?.toMillis() || 0))[0];
  const openAlerts = alertsSnap.docs.map((doc) => doc.data() as AlertDoc).filter((alert) => alert.status === "new");

  await db.collection("users").doc(phone).set(
    {
      phone,
      totalSessions: completedSessions.length,
      lastSessionAt: lastCompletedSession?.completedAt || null,
      activeService: activeSession?.service || null,
      activeLocker: activeSession?.locker || null,
      activeStartedAt: activeSession?.startedAt || null,
      activeMode: activeSession?.serviceMode || null,
      openAlertCount: openAlerts.length
    },
    { merge: true }
  );
}

async function updateDailyAnalytics(session: SessionDoc) {
  if (!session.completedAt) {
    return;
  }

  const dateKey = session.completedAt.toDate().toISOString().slice(0, 10);
  const ref = db.collection("analytics_daily").doc(dateKey);
  const snap = await ref.get();
  const current = snap.data() as { cleaningCount?: number; storingCount?: number; dryingCount?: number; revenue?: number; activeUsers?: number } | undefined;

  await ref.set(
    {
      cleaningCount: (current?.cleaningCount || 0) + (session.serviceMode === "cleaning" ? 1 : 0),
      storingCount: (current?.storingCount || 0) + (session.service === "storing" ? 1 : 0),
      dryingCount: (current?.dryingCount || 0) + (session.serviceMode === "drying" ? 1 : 0),
      revenue: (current?.revenue || 0) + session.amountPaid,
      activeUsers: current?.activeUsers || 0
    },
    { merge: true }
  );
}

function getUtcDateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function getRecentAnalyticsDateKeys(days: number) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const keys: string[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const current = new Date(today);
    current.setUTCDate(today.getUTCDate() - offset);
    keys.push(getUtcDateKey(current));
  }

  return keys;
}

async function getRecentAnalyticsUsage(days = 7) {
  const dateKeys = getRecentAnalyticsDateKeys(days);
  const analyticsDocs = await Promise.all(dateKeys.map((dateKey) => db.collection("analytics_daily").doc(dateKey).get()));

  let hasMissingHistory = false;
  const serviceModeUsage = dateKeys.map((dateKey, index) => {
    const snap = analyticsDocs[index];
    if (!snap.exists) {
      hasMissingHistory = true;
      return {
        date: dateKey,
        cleaning: 0,
        storing: 0,
        drying: 0,
        revenue: 0
      };
    }

    const data = snap.data() as { cleaningCount?: number; storingCount?: number; dryingCount?: number; revenue?: number } | undefined;
    return {
      date: dateKey,
      cleaning: data?.cleaningCount || 0,
      storing: data?.storingCount || 0,
      drying: data?.dryingCount || 0,
      revenue: data?.revenue || 0
    };
  });

  return {
    serviceModeUsage,
    warnings: hasMissingHistory ? [ANALYTICS_WARNING_HISTORY_UNAVAILABLE] : []
  };
}

function getMachineLastSeenAt(machine: MachineDoc) {
  return machine.lastMachineTelemetryAt || machine.updatedAt;
}

function isMachineOnline(machine: MachineDoc) {
  return machine.wifi && Date.now() - getMachineLastSeenAt(machine).toMillis() <= MACHINE_TELEMETRY_STALE_SECONDS * 1000;
}

function buildMachineStatus(machine: MachineDoc, activeFaultCount: number, activeAlertCount: number) {
  return {
    wifiConnected: machine.wifi,
    waterLevel: machine.water,
    lastMachineTelemetryAt: getMachineLastSeenAt(machine).toDate().toISOString(),
    isOnline: isMachineOnline(machine),
    activeFaultCount,
    activeAlertCount
  };
}

function getSessionsCompletedBetween(sessions: StoredSession[], startMs: number, endMs = Date.now()) {
  return sessions.filter((session) => {
    if (session.status !== "completed" || !session.completedAt) {
      return false;
    }
    const completedAt = session.completedAt.toMillis();
    return completedAt >= startMs && completedAt < endMs;
  });
}

function buildRevenueTrendSeries(
  dailyUsage: Array<{ date: string; revenue: number }>,
  range: "today" | "7days" | "30days"
) {
  if (range === "today") {
    return dailyUsage.slice(-1).map((entry) => ({
      label: entry.date,
      revenue: entry.revenue
    }));
  }

  const sliceSize = range === "7days" ? 7 : 30;
  return dailyUsage.slice(-sliceSize).map((entry) => ({
    label: entry.date,
    revenue: entry.revenue
  }));
}

export async function logAdminAction(adminUid: string, action: string, target: string) {
  await db.collection("admin_logs").add({
    adminUid,
    action: sanitizeAdminLogValue(action, "Action"),
    target: sanitizeAdminLogValue(target, "admin"),
    createdAt: currentTimestamp()
  } satisfies AdminLogDoc);
  await notifyAdminRealtime("admin-log", ADMIN_ACCOUNT_TARGETS);
}

export async function queueCommand(
  service: ServiceType | "admin",
  locker: number | "all",
  action: DeviceCommandAction,
  source: string,
  options?: QueueCommandOptions
) {
  const defaultPayload =
    service === "admin" || locker === "all"
      ? "0"
      : String(getPhysicalSlotId(service, locker));
  const payload = typeof options?.payload === "string" ? options.payload : defaultPayload;
  const topic = getCommandTopic(service, locker, action);
  const commandRef = db.collection("device_commands").doc();
  const requestedAt = currentTimestamp();

  await commandRef.set({
    machineId: DEFAULT_MACHINE_ID,
    action,
    topic,
    payload,
    source,
    status: "requested",
    createdAt: requestedAt,
    requestedAt,
    publishedAt: null,
    failedAt: null,
    lastError: null
  });

  try {
    await publishMqttCommand(topic, payload);
  } catch (error) {
    const lastError = error instanceof Error ? error.message : "Unknown MQTT publish error";
    await commandRef.set(
      {
        status: "failed",
        failedAt: currentTimestamp(),
        lastError
      },
      { merge: true }
    );
    throw new Error("Unable to deliver device command right now");
  }

  await commandRef.set(
    {
      status: "published",
      publishedAt: currentTimestamp()
    },
    { merge: true }
  ).catch((error) => {
    console.error("[device_commands] failed to mark published", error);
  });
}

async function getOrderedLockers() {
  const lockerSnap = await db.collection("lockers").get();
  return lockerSnap.docs
    .map((doc) => doc.data() as LockerDoc)
    .sort((left, right) => {
      const leftLayout = getLockerLayoutByService(left.service, left.locker);
      const rightLayout = getLockerLayoutByService(right.service, right.locker);
      return (leftLayout?.id || 0) - (rightLayout?.id || 0);
    });
}

async function getLockersWithSessions() {
  const lockers = await getOrderedLockers();
  const [sessionById, activeSessionByLocker] = await Promise.all([
    getSessionsByIds(lockers.map((locker) => locker.currentSessionId || "")),
    getActiveSessionsByLocker()
  ]);

  const lockerEntries = await Promise.all(
    lockers.map(async (locker) => {
      const key = `${locker.service}:${locker.locker}`;
      const activeSession = activeSessionByLocker.get(key);
      if (activeSession) {
        return {
          locker,
          session: activeSession
        };
      }

      const referencedSession = locker.currentSessionId ? sessionById.get(locker.currentSessionId) || null : null;
      if (referencedSession) {
        return {
          locker,
          session: referencedSession
        };
      }

      const latestCheckoutSession = await getLatestCheckoutSessionForLocker(locker.service, locker.locker);
      return {
        locker,
        session: latestCheckoutSession
      };
    })
  );

  return lockerEntries;
}

async function getLockerViewData() {
  const machine = await getMachineDoc();
  const lockerWithSessions = await getLockersWithSessions();

  return {
    machine,
    lockers: lockerWithSessions.map(({ locker, session }) => mapLockerToClient(locker, session, machine)),
    lockerWithSessions,
    diagnostics: buildDiagnostics(lockerWithSessions, machine),
    consumables: buildConsumables(lockerWithSessions, machine)
  };
}

async function verifyLockerCredentials(session: StoredSession, pin: string, phone: string | null | undefined) {
  if (isUnlockLocked(session)) {
    throw new Error("Too many failed unlock attempts. Please wait and try again.");
  }

  const sanitizedPhone = sanitizePhone(phone);
  const pinMatches = await doesPinMatchSession(session, pin);

  if (!pinMatches) {
    const failedAttempts = getActiveUnlockFailureCount(session) + 1;
    const shouldLock = failedAttempts >= MAX_UNLOCK_ATTEMPTS;
    const lockedUntil = shouldLock ? Timestamp.fromMillis(Date.now() + UNLOCK_LOCKOUT_MINUTES * 60 * 1000) : null;

    await db.collection("sessions").doc(session.id).update({
      failedUnlockAttempts: failedAttempts,
      lastFailedUnlockAt: currentTimestamp(),
      lockedUntil
    });
    await createSecurityEvent({
      type: "failed_login",
      phone: sanitizedPhone || session.phone,
      service: session.service,
      locker: session.locker
    });
    throw new Error(shouldLock ? "Too many failed unlock attempts. Please wait and try again." : "Unable to verify locker credentials");
  }

  return sanitizedPhone;
}

export async function listPublicLockers() {
  await cleanupStalePendingSessions();
  const machine = await getMachineDoc();
  const lockerWithSessions = await getLockersWithSessions();
  const lockers = lockerWithSessions.map(({ locker, session }) => mapLockerToClient(locker, session, machine));

  if (lockerWithSessions.length > 0) {
    const batch = db.batch();
    for (const { locker, session } of lockerWithSessions) {
      const detail = buildLockerDetailView(machine, locker, session as StoredSession | null);
      batch.set(db.collection(PUBLIC_KIOSK_VIEWS_COLLECTION).doc(String(detail.locker.id)), buildPublicKioskView(detail), {
        merge: true
      });
    }
    await batch.commit();
  }

  return lockers;
}

export async function syncPublicKioskViews() {
  await refreshPublicKioskViews(LOCKER_LAYOUT.map((layout) => ({ service: layout.service, locker: layout.locker })));
}

export async function getCurrentDevTarget() {
  const candidates = (
    await Promise.all(
      LOCKER_LAYOUT.map(async (layout) => {
        const session = await getLatestCheckoutSessionForLocker(layout.service, layout.locker);
        if (!session || !CHECKOUT_SESSION_STATUSES.includes(session.status)) {
          return null;
        }

        const anchorMillis =
          session.readyAt?.toMillis() ||
          session.startedAt?.toMillis() ||
          session.paidAt?.toMillis() ||
          session.createdAt?.toMillis() ||
          0;

        return {
          service: layout.service,
          locker: layout.locker,
          routeId: layout.id,
          sessionStatus: session.status,
          anchorMillis
        };
      })
    )
  ).filter((candidate): candidate is NonNullable<typeof candidate> => !!candidate);

  candidates.sort((left, right) => right.anchorMillis - left.anchorMillis || right.routeId - left.routeId);
  const current = candidates[0] || null;
  if (!current) {
    return null;
  }

  return {
    service: current.service,
    locker: current.locker,
    routeId: current.routeId,
    sessionStatus: current.sessionStatus
  };
}

export async function getLockerDetail(service: ServiceType, locker: number) {
  await cleanupStalePendingSessions();
  const machine = await getMachineDoc();
  const lockerDoc = await getLockerDoc(service, locker);
  if (!lockerDoc) {
    return null;
  }

  const session = await getLatestCheckoutSessionForLocker(service, locker);
  const detail = buildLockerDetailView(machine, lockerDoc, session);
  await db.collection(PUBLIC_KIOSK_VIEWS_COLLECTION).doc(String(detail.locker.id)).set(buildPublicKioskView(detail), { merge: true });

  return detail;
}

export async function startCheckout(
  service: ServiceType,
  locker: number,
  options?: { helmetType?: string | null; serviceMode?: ServiceMode | null }
) {
  await cleanupStalePendingSessions();
  const lockerDoc = await getLockerDoc(service, locker);
  const machine = await getMachineDoc();
  const modePolicy = resolveModePolicy(machine, service, options?.serviceMode, options?.helmetType);

  if (!lockerDoc?.enabled) {
    throw new Error("Locker is disabled");
  }

  if (lockerDoc.occupied) {
    throw new Error("Locker is already occupied");
  }

  const latestCheckoutSession = await getLatestCheckoutSessionForLocker(service, locker);
  const hasOnlyFreshCheckoutPending =
    !!latestCheckoutSession &&
    latestCheckoutSession.status === "pending_payment" &&
    !latestCheckoutSession.startedAt &&
    !latestCheckoutSession.readyAt &&
    !latestCheckoutSession.resumeStatus;

  if (latestCheckoutSession && !hasOnlyFreshCheckoutPending) {
    throw new Error("Locker is already occupied");
  }

  const pendingResolution = await resolvePendingCheckoutForLocker(service, locker);
  if (pendingResolution.currentPending) {
    await pendingResolution.currentPending.ref.update({
      status: "cancelled",
      cancelledAt: currentTimestamp(),
      paymentOpenedAt: null,
      paymentOpenedAmountPaid: pendingResolution.currentPending.session.amountPaid
    });
    clearPaymentIdleTimeout(pendingResolution.currentPending.id);
  }

  const sessionRef = db.collection("sessions").doc();
  const createdAt = currentTimestamp();
  const sessionDoc: SessionDoc = {
    machineId: DEFAULT_MACHINE_ID,
    service,
    serviceMode: modePolicy.mode,
    locker,
    status: "pending_payment",
    phone: null,
    pinHash: null,
    amountDue: modePolicy.amountDue,
    amountPaid: 0,
    durationSeconds: modePolicy.durationSeconds,
    createdAt,
    paidAt: null,
    startedAt: null,
    readyAt: null,
    completedAt: null,
    cancelledAt: null,
    paymentOpenedAt: createdAt,
    paymentOpenedAmountPaid: 0,
    helmetType: modePolicy.helmetType,
    recurringChargeAmount: modePolicy.amountDue,
    resumeStatus: null,
    failedUnlockAttempts: 0,
    lastFailedUnlockAt: null,
    lockedUntil: null,
    endingReminderSentAt: null
  };

  await sessionRef.set(sessionDoc);

  try {
    await openPaymentTransactionForSession(
      {
        id: sessionRef.id,
        ...sessionDoc
      },
      {
        scheduleIdleTimeout: true,
        strict: true
      }
    );
  } catch (error) {
    await sessionRef.update({
      status: "cancelled",
      cancelledAt: currentTimestamp(),
      paymentOpenedAt: null,
      paymentOpenedAmountPaid: 0
    });
    throw error;
  }

  await refreshLockerProjection(service, locker);
  await notifySystemRealtime("checkout-started", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });

  return {
    sessionId: sessionRef.id,
    amountDue: modePolicy.amountDue,
    amountPaid: 0,
    outstandingDue: modePolicy.amountDue,
    serviceMode: modePolicy.mode
  };
}

async function applyPaymentWithQuery(query: FirebaseFirestore.Query, amount: number) {
  function getPendingPaymentPriority(session: SessionDoc) {
    if (session.status !== "pending_payment") {
      return 0;
    }

    return session.resumeStatus || session.startedAt || session.readyAt ? 20 : 10;
  }

  function getPaymentOpenedAtMillis(session: SessionDoc) {
    const openedAt = session.paymentOpenedAt;
    if (!openedAt) {
      return 0;
    }

    try {
      return openedAt.toMillis();
    } catch {
      return 0;
    }
  }

  function comparePendingPaymentCandidates(left: StoredSession, right: StoredSession) {
    const leftOpenedAtMillis = getPaymentOpenedAtMillis(left);
    const rightOpenedAtMillis = getPaymentOpenedAtMillis(right);
    const leftHasOpenPayment = leftOpenedAtMillis > 0;
    const rightHasOpenPayment = rightOpenedAtMillis > 0;

    if (leftHasOpenPayment !== rightHasOpenPayment) {
      return leftHasOpenPayment ? -1 : 1;
    }

    if (leftHasOpenPayment && rightHasOpenPayment && leftOpenedAtMillis !== rightOpenedAtMillis) {
      return rightOpenedAtMillis - leftOpenedAtMillis;
    }

    return compareSessionCandidates(left, right, getPendingPaymentPriority);
  }

  const result = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(query);
    if (snap.empty) {
      throw new Error("No pending payment session found");
    }

    const candidates = snap.docs.map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) })) as StoredSession[];
    const selectedSession = [...candidates].sort(comparePendingPaymentCandidates)[0];
    if (!selectedSession) {
      throw new Error("No pending payment session found");
    }

    const doc = snap.docs.find((candidate) => candidate.id === selectedSession.id);
    if (!doc) {
      throw new Error("Session not found");
    }

    const session = selectedSession;
    const amountPaid = Math.max(0, session.amountPaid + amount);
    const isFullyPaid = amountPaid >= session.amountDue;
    const paymentOpenedAmountPaid = typeof session.paymentOpenedAmountPaid === "number" ? session.paymentOpenedAmountPaid : 0;
    const receivedCoinAfterOpen = amountPaid > paymentOpenedAmountPaid;
    const shouldTrackIdlePayment = session.status === "pending_payment" && !isFullyPaid;
    const updates: Partial<SessionDoc> = {
      amountPaid,
      paidAt: isFullyPaid ? currentTimestamp() : null
    };

    if (shouldTrackIdlePayment) {
      updates.paymentOpenedAt = currentTimestamp();
      updates.paymentOpenedAmountPaid = amountPaid;
    } else if (receivedCoinAfterOpen) {
      updates.paymentOpenedAt = null;
      updates.paymentOpenedAmountPaid = amountPaid;
    }

    if (isFullyPaid && session.status === "pending_payment" && session.resumeStatus) {
      updates.status = session.resumeStatus;
      updates.resumeStatus = null;
    }

    if (typeof session.recurringChargeAmount !== "number" && session.amountDue > 0) {
      updates.recurringChargeAmount = session.amountDue;
    }

    const response = {
      sessionId: doc.id,
      amountDue: session.amountDue,
      amountPaid,
      outstandingDue: Math.max(0, session.amountDue - amountPaid)
    };

    transaction.update(doc.ref, updates);

    return {
      response,
      service: session.service,
      locker: session.locker,
      clearIdleTimeout: !shouldTrackIdlePayment && receivedCoinAfterOpen,
      scheduleIdleTimeout: shouldTrackIdlePayment
    };
  });

  if (result.clearIdleTimeout) {
    clearPaymentIdleTimeout(result.response.sessionId);
  }

  if (result.scheduleIdleTimeout) {
    schedulePaymentIdleTimeout(result.response.sessionId);
  }

  await refreshLockerProjection(result.service, result.locker);
  await notifySystemRealtime("payment-applied", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });

  return result.response;
}

export async function applyPayment(service: ServiceType, locker: number, amount: number) {
  await getLatestCheckoutSessionForLocker(service, locker);

  const query = db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("service", "==", service)
    .where("locker", "==", locker)
    .where("status", "==", "pending_payment")
    .orderBy("createdAt", "desc")
    .limit(25);

  return applyPaymentWithQuery(query, amount);
}

export async function applyDevicePayment(amount: number) {
  await syncRecurringChargesForOverdueSessions();

  const query = db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "==", "pending_payment")
    .orderBy("createdAt", "desc")
    .limit(25);

  return applyPaymentWithQuery(query, amount);
}

function isCheckoutAlreadyConfirmedStatus(status: SessionStatus) {
  return status === "awaiting_start" || status === "occupied" || status === "cleaning" || status === "ready" || status === "retrieval_open";
}

export async function confirmCheckout(service: ServiceType, locker: number, sessionId: string, phone: string, pin: string) {
  const session = await getSession(sessionId);
  if (!session || session.service !== service || session.locker !== locker) {
    throw new Error("Session not found");
  }

  if (session.status !== "pending_payment") {
    if (isCheckoutAlreadyConfirmedStatus(session.status)) {
      await refreshLockerProjection(service, locker);
      await upsertUserSummary(session.phone);
      return;
    }

    throw new Error("Session is no longer waiting for payment");
  }

  if (session.amountPaid < session.amountDue) {
    throw new Error("Payment is incomplete");
  }

  const machine = await getMachineDoc();
  const modePolicy = resolveModePolicy(machine, service, session.serviceMode, session.helmetType);
  const now = currentTimestamp();
  const nextStatus: SessionStatus = modePolicy.requiresManualStart ? "awaiting_start" : "occupied";
  const sanitizedPhone = sanitizePhone(phone);
  const normalizedPin = pin.trim();
  const pinHash = await bcrypt.hash(normalizedPin || pin, 10);

  await queueCommand(service, locker, "open", "kiosk-confirm");

  await db.collection("sessions").doc(sessionId).update({
    phone: sanitizedPhone,
    pinHash,
    status: nextStatus,
    paidAt: session.paidAt || now,
    startedAt: modePolicy.requiresManualStart ? null : now,
    readyAt: null,
    recurringChargeAmount: session.recurringChargeAmount || session.amountDue,
    resumeStatus: null,
    failedUnlockAttempts: 0,
    lastFailedUnlockAt: null,
    lockedUntil: null,
    endingReminderSentAt: null
  });
  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).set(
    {
      helmet: !modePolicy.requiresManualStart,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await refreshLockerProjection(service, locker);
  await upsertUserSummary(sanitizedPhone);
  await notifySystemRealtime("checkout-confirmed", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });
}

export async function startService(service: ServiceType, locker: number) {
  if (service !== "cleaning") {
    throw new Error("Start action is only available for cleaning slots");
  }

  const session = await getActiveSessionForLocker(service, locker);
  if (!session) {
    throw new Error("No active session found");
  }

  const lockerDoc = await getLockerDoc(service, locker);
  if (!lockerDoc) {
    throw new Error("Locker not found");
  }

  if (!lockerDoc.helmet || !lockerDoc.door) {
    throw new Error("Helmet load and closed door confirmation are required before start");
  }

  const machine = await getMachineDoc();
  const modePolicy = resolveModePolicy(machine, service, session.serviceMode, session.helmetType);
  if (!modePolicy.requiresManualStart) {
    throw new Error("Service is not ready to start");
  }

  if (session.status !== "awaiting_start" && session.status !== "occupied" && session.status !== "cleaning") {
    throw new Error("Service is not ready to start");
  }

  const resolvedMode = session.serviceMode || modePolicy.mode;
  const helmetConfig = modePolicy.helmetType ? getHelmetConfig(machine, modePolicy.helmetType) : null;
  const fallbackHelmetType = getDefaultHelmetTypeId(machine);
  const helmetName = modePolicy.helmetType
    ? getHelmetConfig(machine, modePolicy.helmetType).name
    : getHelmetConfig(machine, fallbackHelmetType).name;
  const dryingStageSeconds = helmetConfig
    ? {
        stage1: Math.max(60, Math.round(helmetConfig.dryingStage1Seconds)),
        stage2: Math.max(60, Math.round(helmetConfig.dryingStage2Seconds)),
        stage3: Math.max(60, Math.round(helmetConfig.dryingStage3Seconds))
      }
    : null;
  const stage1Minutes = dryingStageSeconds ? Math.max(1, Math.round(dryingStageSeconds.stage1 / 60)) : null;
  const stage2Minutes = dryingStageSeconds ? Math.max(1, Math.round(dryingStageSeconds.stage2 / 60)) : null;
  const stage3Minutes = dryingStageSeconds ? Math.max(1, Math.round(dryingStageSeconds.stage3 / 60)) : null;
  const dryingDurationMinutes =
    stage1Minutes && stage2Minutes && stage3Minutes
      ? stage1Minutes + stage2Minutes + stage3Minutes
      : 0;
  const cleaningMinutes =
    resolvedMode === "cleaning"
      ? Math.max(1, Math.round((helmetConfig?.cleaningDurationSeconds ?? modePolicy.durationSeconds) / 60))
      : null;
  const configuredDurationMinutes =
    resolvedMode === "cleaning"
      ? Math.max(1, (cleaningMinutes || 0) + dryingDurationMinutes)
      : resolvedMode === "drying"
        ? Math.max(1, dryingDurationMinutes || Math.round(modePolicy.durationSeconds / 60))
        : Math.max(1, Math.round(modePolicy.durationSeconds / 60));

  const startPayloadBody: {
    slot: number;
    type: "cleaning" | "drying" | "storing";
    helmet: string | null;
    time: number;
    cleaningMinutes?: number;
    stage1Minutes?: number;
    stage2Minutes?: number;
    stage3Minutes?: number;
  } = {
    slot: getPhysicalSlotId(service, locker),
    type: mapServiceModeToDeviceStartType(resolvedMode),
    helmet: helmetName,
    time: configuredDurationMinutes
  };

  if (resolvedMode === "cleaning") {
    startPayloadBody.cleaningMinutes = cleaningMinutes || Math.max(1, Math.round(modePolicy.durationSeconds / 60));
    startPayloadBody.stage1Minutes = stage1Minutes || 0;
    startPayloadBody.stage2Minutes = stage2Minutes || 0;
    startPayloadBody.stage3Minutes = 0;
  } else if (resolvedMode === "drying") {
    startPayloadBody.stage1Minutes = stage1Minutes || 0;
    startPayloadBody.stage2Minutes = stage2Minutes || 0;
    startPayloadBody.stage3Minutes = stage3Minutes || 0;
  }

  const startPayload = JSON.stringify(startPayloadBody);

  if (session.status === "awaiting_start") {
    await queueCommand("cleaning", locker, "start", "kiosk-start", { payload: startPayload });
    await db.collection("sessions").doc(session.id).update({
      status: "occupied",
      startedAt: session.startedAt || currentTimestamp(),
      readyAt: null,
      endingReminderSentAt: null,
      dryingStage1NotifiedAt: null,
      dryingStage2NotifiedAt: null,
      dryingStage3NotifiedAt: null
    });
  } else if (modeUsesCleaningHardware(session.serviceMode)) {
    await queueCommand("cleaning", locker, "start", "kiosk-start", { payload: startPayload });
  }
  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).set(
    {
      helmet: true,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await refreshLockerProjection(service, locker);
  await notifySystemRealtime("service-started", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });
}

function assertSessionCanBeUnlocked(session: StoredSession) {
  const isPaidPendingSession =
    session.status === "pending_payment" &&
    session.amountPaid >= session.amountDue &&
    Boolean(session.resumeStatus);

  if (session.status === "pending_payment") {
    if (session.amountPaid < session.amountDue) {
      throw new Error("Additional payment is required before retrieval");
    }

    if (!session.resumeStatus) {
      throw new Error("Session is waiting for checkout confirmation");
    }
  }

  if (!ACTIVE_SESSION_STATUSES.includes(session.status) && !isPaidPendingSession) {
    throw new Error("No active session found");
  }
}

async function openLockerAndCompleteSession(service: ServiceType, locker: number, session: StoredSession, source: string) {
  if (shouldStopCleaningHardwareOnRetrieve(session)) {
    await queueCommand("cleaning", locker, "stop", `${source}-prestop`);
  }

  await queueCommand(service, locker, "open", source);
  await completeLockerSession(service, locker, session, source);
}

async function verifyOtpRecovery(
  service: ServiceType,
  locker: number,
  phone: string,
  otp: string,
  options: { consume: boolean }
) {
  const sanitizedPhone = sanitizePhone(phone);
  if (!sanitizedPhone) {
    throw new Error("Phone number is required");
  }

  const recovery = await getOtpRecovery(service, locker, sanitizedPhone);
  if (!recovery) {
    throw new Error("No OTP request found. Please request a new code.");
  }

  if (recovery.consumedAt) {
    throw new Error("OTP code has already been used. Request a new code.");
  }

  if (recovery.expiresAt.toMillis() <= Date.now()) {
    throw new Error("OTP code has expired. Request a new code.");
  }

  if ((recovery.attempts || 0) >= (recovery.maxAttempts || OTP_MAX_ATTEMPTS)) {
    throw new Error("OTP attempt limit reached. Request a new code.");
  }

  const normalizedOtp = normalizeOtpCode(otp);
  const otpMatches = await doesCodeMatchHash(recovery.otpHash, normalizedOtp);
  if (!otpMatches) {
    const nextAttempts = (recovery.attempts || 0) + 1;
    await db.collection(OTP_RECOVERY_COLLECTION).doc(recovery.id).set(
      {
        attempts: nextAttempts,
        verifiedAt: null
      },
      { merge: true }
    );
    await createSecurityEvent({
      type: "failed_login",
      phone: sanitizedPhone,
      service,
      locker
    });
    throw new Error("Invalid OTP code");
  }

  const session = await getSession(recovery.sessionId);
  if (!session) {
    throw new Error("No active session found");
  }

  const resolvedSession = await applyRecurringChargesToSession(session);
  if (!resolvedSession) {
    throw new Error("No active session found");
  }

  if (resolvedSession.service !== service || resolvedSession.locker !== locker) {
    throw new Error("OTP code is no longer valid for this locker");
  }

  const sessionPhone = sanitizePhone(resolvedSession.phone);
  if (!sessionPhone || sessionPhone !== sanitizedPhone) {
    throw new Error("Phone number does not match the active locker session");
  }

  if (!CHECKOUT_SESSION_STATUSES.includes(resolvedSession.status)) {
    throw new Error("No active session found");
  }

  await db.collection(OTP_RECOVERY_COLLECTION).doc(recovery.id).set(
    {
      verifiedAt: currentTimestamp(),
      consumedAt: options.consume ? currentTimestamp() : null
    },
    { merge: true }
  );

  return {
    phone: sanitizedPhone,
    session: resolvedSession
  };
}

export async function unlockLocker(
  service: ServiceType,
  locker: number,
  pin: string,
  phone?: string | null,
  sessionId?: string | null
) {
  const session = await resolveUnlockSessionForLocker(service, locker, pin, phone, sessionId);
  if (!session) {
    throw new Error("No active session found");
  }

  if (session.status === "pending_payment" && session.amountPaid < session.amountDue) {
    await openPaymentTransactionForSession(session, { strict: false, scheduleIdleTimeout: true });
  }

  assertSessionCanBeUnlocked(session);
  await verifyLockerCredentials(session, pin, phone);
  await openLockerAndCompleteSession(service, locker, session, "kiosk-unlock");
}

export async function verifyPinRecoveryCode(service: ServiceType, locker: number, phone: string, otp: string) {
  await verifyOtpRecovery(service, locker, phone, otp, { consume: false });
}

export async function unlockLockerWithRecoveryCode(service: ServiceType, locker: number, phone: string, otp: string) {
  const { session } = await verifyOtpRecovery(service, locker, phone, otp, { consume: true });

  if (session.status === "pending_payment" && session.amountPaid < session.amountDue) {
    await openPaymentTransactionForSession(session, { strict: false, scheduleIdleTimeout: true });
  }

  assertSessionCanBeUnlocked(session);
  await openLockerAndCompleteSession(service, locker, session, "kiosk-otp-unlock");
}

export async function changeLockerPinWithRecoveryCode(
  service: ServiceType,
  locker: number,
  phone: string,
  otp: string,
  pin: string
) {
  const { session } = await verifyOtpRecovery(service, locker, phone, otp, { consume: true });
  const normalizedPin = pin.trim();
  const pinHash = await bcrypt.hash(normalizedPin || pin, 10);
  await db.collection("sessions").doc(session.id).set(
    {
      pinHash,
      failedUnlockAttempts: 0,
      lastFailedUnlockAt: null,
      lockedUntil: null
    },
    { merge: true }
  );
}

async function completeLockerSession(
  service: ServiceType,
  locker: number,
  session: StoredSession,
  source: string
) {
  const completedAt = currentTimestamp();
  const completedSession: SessionDoc = {
    ...session,
    status: "completed",
    completedAt
  };

  await db.collection("sessions").doc(session.id).update({
    status: "completed",
    completedAt,
    readyAt: null,
    resumeStatus: null,
    failedUnlockAttempts: 0,
    lastFailedUnlockAt: null,
    lockedUntil: null,
    endingReminderSentAt: null
  });
  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).set(
    {
      helmet: false,
      door: true,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  await refreshLockerProjection(service, locker);
  await updateDailyAnalytics(completedSession);
  await upsertUserSummary(session.phone);
  await notifySystemRealtime(source, {
    publicTargets: PUBLIC_REALTIME_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });
}

export async function createAlert(payload: {
  phone?: string | null;
  service?: ServiceType | null;
  locker?: number | null;
  category?: "general" | "machine" | "kiosk" | "inquiry" | null;
  message: string;
}) {
  const sanitizedPhone = sanitizePhone(payload.phone);
  const ref = await db.collection("alerts").add({
    phone: sanitizedPhone,
    locker: payload.locker || null,
    service: payload.service || null,
    category: payload.category || "general",
    message: sanitizeAlertMessage(payload.message),
    status: "new",
    createdAt: currentTimestamp()
  } satisfies AlertDoc);

  await upsertUserSummary(sanitizedPhone);
  await notifyAdminRealtime("alert-created", ADMIN_ALERT_TARGETS);
  return ref.id;
}

export async function requestPinRecovery(payload: { phone?: string | null; service?: ServiceType | null; locker?: number | null }) {
  const sanitizedPhone = sanitizePhone(payload.phone);
  if (!sanitizedPhone) {
    throw new Error("Phone number is required");
  }

  if (!payload.service || !payload.locker) {
    throw new Error("Locker context is required");
  }

  const session = await getLatestCheckoutSessionForLocker(payload.service, payload.locker);
  if (!session) {
    throw new Error("No active session found");
  }

  const sessionPhone = sanitizePhone(session.phone);
  if (!sessionPhone || sessionPhone !== sanitizedPhone) {
    throw new Error("Phone number does not match the active locker session");
  }

  const otp = generateOtpCode();
  const otpHash = await bcrypt.hash(otp, 8);
  const recoveryId = getOtpRecoveryDocId(payload.service, payload.locker, sanitizedPhone);

  await db.collection(OTP_RECOVERY_COLLECTION).doc(recoveryId).set({
    machineId: DEFAULT_MACHINE_ID,
    service: payload.service,
    locker: payload.locker,
    phone: sanitizedPhone,
    sessionId: session.id,
    otpHash,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    createdAt: currentTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + OTP_EXPIRES_IN_SECONDS * 1000),
    verifiedAt: null,
    consumedAt: null
  } satisfies OtpRecoveryDoc);

  await publishMqttCommand(
    OTP_MQTT_TOPIC,
    JSON.stringify({
      number: sanitizedPhone,
      otp
    })
  );

  await createSecurityEvent({
    type: "otp_request",
    phone: sanitizedPhone,
    service: payload.service || null,
    locker: payload.locker || null
  });

  return {
    ok: true,
    expiresInSeconds: OTP_EXPIRES_IN_SECONDS
  };
}

export async function listAlerts() {
  const snap = await db.collection("alerts").orderBy("createdAt", "desc").limit(100).get();
  return snap.docs.map((doc) => mapAlertToClient(doc.id, doc.data() as AlertDoc));
}

export async function acknowledgeAlert(id: string) {
  const ref = db.collection("alerts").doc(id);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new Error("Alert not found");
  }

  const alert = snap.data() as AlertDoc;
  await ref.update({ status: "acknowledged" });
  await upsertUserSummary(alert.phone);
  await notifyAdminRealtime("alert-acknowledged", ADMIN_ALERT_TARGETS);
}

export async function acknowledgeFault(id: string) {
  await db.collection("faults").doc(id).update({ acknowledged: true });
  await notifyAdminRealtime("fault-acknowledged", ADMIN_FAULT_TARGETS);
}

export async function clearAcknowledgedFaults() {
  const snap = await db.collection("faults").where("acknowledged", "==", true).get();
  await Promise.all(snap.docs.map((doc) => doc.ref.delete()));
  await notifyAdminRealtime("faults-cleared", ADMIN_FAULT_TARGETS);
}

export async function setLockerEnabled(service: ServiceType, locker: number, enabled: boolean, adminUid: string) {
  const lockerRef = db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker));
  const sessionToEnd = enabled ? null : await getSessionForLockerProjection(service, locker);

  if (!enabled) {
    if (sessionToEnd && shouldStopCleaningHardwareOnRetrieve(sessionToEnd)) {
      await queueCommand("cleaning", locker, "stop", `admin:${adminUid}:disable-prestop`);
    }

    await queueCommand(service, locker, "open", `admin:${adminUid}:disable`);

    if (sessionToEnd) {
      await completeLockerSession(service, locker, sessionToEnd, "admin-locker-disabled");
    }
  }

  await lockerRef.set(
    {
      enabled,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  await refreshPublicKioskView(service, locker);
  await logAdminAction(
    adminUid,
    enabled ? "Enable locker" : sessionToEnd ? "Disable locker and end session" : "Disable locker",
    `${service}-${locker}`
  );
  await notifySystemRealtime("locker-enabled", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_LOCKER_CONTROL_TARGETS
  });
}

export async function openLocker(service: ServiceType, locker: number, adminUid: string) {
  const session = await getActiveSessionForLocker(service, locker);
  if (session) {
    if (shouldStopCleaningHardwareOnRetrieve(session)) {
      await queueCommand(service, locker, "stop", `admin:${adminUid}`);
    }

    await queueCommand(service, locker, "open", `admin:${adminUid}`);
    await completeLockerSession(service, locker, session, "admin-locker-opened");
    await logAdminAction(adminUid, "Open locker and end session", `${service}-${locker}`);
    return { status: "completed", endedSession: true };
  }

  await queueCommand(service, locker, "open", `admin:${adminUid}`);
  await logAdminAction(adminUid, "Open locker", `${service}-${locker}`);
  return { status: "opened", endedSession: false };
}

export async function openAllLockers(adminUid: string) {
  await queueCommand("admin", "all", "open", `admin:${adminUid}`);
  await logAdminAction(adminUid, "Emergency unlock all", "all-lockers");

  const machine = await getMachineDoc();
  const phone = sanitizePhone(machine.contactPhone);
  if (!phone) {
    return;
  }

  try {
    await publishMqttCommand(
      MESSAGE_MQTT_TOPIC,
      JSON.stringify({
        number: phone,
        message: `Helmerry: Emergency unlock triggered at ${new Date().toISOString()}.`
      })
    );
  } catch (error) {
    console.error("[sms] failed to publish emergency unlock notification", error);
  }
}

export async function extendLockerTime(service: ServiceType, locker: number, minutes: number, adminUid: string) {
  const session = await getActiveSessionForLocker(service, locker);
  if (!session) {
    throw new Error("No active session to extend");
  }

  const nextDurationSeconds = getSessionDurationSeconds(session) + minutes * 60;
  await db.collection("sessions").doc(session.id).set(
    {
      durationSeconds: nextDurationSeconds,
      endingReminderSentAt: null
    },
    { merge: true }
  );
  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).set(
    {
      remainingSeconds: Math.max(0, nextDurationSeconds - Math.floor((Date.now() - (session.startedAt?.toMillis() || Date.now())) / 1000)),
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  await refreshPublicKioskView(service, locker);
  await logAdminAction(adminUid, "Extend locker time", `${service}-${locker}:${minutes}m`);
  await notifySystemRealtime("locker-extended", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_LOCKER_CONTROL_TARGETS
  });
}

export async function updatePrice(service: PricingService, price: number, adminUid: string) {
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      prices: {
        [service]: price
      },
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Update price", `${service}:${price}`);
  await notifySystemRealtime("price-updated", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

export async function updateHelmetTypeDuration(
  helmetType: HelmetTypeId,
  updates: {
    name?: string;
    dryingSeconds?: number;
    dryingStage1Seconds?: number;
    dryingStage2Seconds?: number;
    dryingStage3Seconds?: number;
    cleaningSeconds?: number;
    cleaningPrice?: number;
    enabled?: boolean;
  },
  adminUid: string
) {
  const deriveStagesFromTotal = (totalSeconds: number) => {
    const total = Math.max(180, Math.round(totalSeconds));
    const stage1 = Math.max(60, Math.round(total / 3));
    const stage2 = Math.max(60, Math.round((total - stage1) / 2));
    const stage3 = Math.max(60, total - stage1 - stage2);
    return { stage1, stage2, stage3 };
  };

  const machine = await getMachineDoc();
  const currentConfig = getHelmetConfig(machine, helmetType);

  let nextStage1 = updates.dryingStage1Seconds ?? currentConfig.dryingStage1Seconds;
  let nextStage2 = updates.dryingStage2Seconds ?? currentConfig.dryingStage2Seconds;
  let nextStage3 = updates.dryingStage3Seconds ?? currentConfig.dryingStage3Seconds;

  if (
    typeof updates.dryingSeconds === "number" &&
    typeof updates.dryingStage1Seconds !== "number" &&
    typeof updates.dryingStage2Seconds !== "number" &&
    typeof updates.dryingStage3Seconds !== "number"
  ) {
    const derived = deriveStagesFromTotal(updates.dryingSeconds);
    nextStage1 = derived.stage1;
    nextStage2 = derived.stage2;
    nextStage3 = derived.stage3;
  }

  const normalizedStage1 = Math.max(60, Math.round(nextStage1));
  const normalizedStage2 = Math.max(60, Math.round(nextStage2));
  const normalizedStage3 = Math.max(60, Math.round(nextStage3));
  const nextDryingTotal = normalizedStage1 + normalizedStage2 + normalizedStage3;

  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      helmetTypes: {
        [helmetType]: {
          ...currentConfig,
          name: updates.name ?? currentConfig.name,
          dryingDurationSeconds: nextDryingTotal,
          dryingStage1Seconds: normalizedStage1,
          dryingStage2Seconds: normalizedStage2,
          dryingStage3Seconds: normalizedStage3,
          cleaningDurationSeconds: updates.cleaningSeconds ?? currentConfig.cleaningDurationSeconds,
          cleaningPrice: updates.cleaningPrice ?? currentConfig.cleaningPrice,
          enabled: updates.enabled ?? currentConfig.enabled
        }
      },
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  await syncPublicKioskViews();
  await logAdminAction(
    adminUid,
    "Update helmet config",
    `${helmetType}:name=${updates.name ?? currentConfig.name},dry=${nextDryingTotal}s(stages:${normalizedStage1}/${normalizedStage2}/${normalizedStage3}),clean=${updates.cleaningSeconds ?? currentConfig.cleaningDurationSeconds}s,price=${updates.cleaningPrice ?? currentConfig.cleaningPrice},enabled=${updates.enabled ?? currentConfig.enabled}`
  );
  await notifySystemRealtime("helmet-timer-updated", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

export async function createHelmetType(
  input: {
    id?: string;
    name: string;
    dryingSeconds: number;
    dryingStage1Seconds?: number;
    dryingStage2Seconds?: number;
    dryingStage3Seconds?: number;
    cleaningSeconds: number;
    cleaningPrice: number;
    enabled?: boolean;
  },
  adminUid: string
) {
  const deriveStagesFromTotal = (totalSeconds: number) => {
    const total = Math.max(180, Math.round(totalSeconds));
    const stage1 = Math.max(60, Math.round(total / 3));
    const stage2 = Math.max(60, Math.round((total - stage1) / 2));
    const stage3 = Math.max(60, total - stage1 - stage2);
    return { stage1, stage2, stage3 };
  };

  const machine = await getMachineDoc();
  const helmetType = slugifyHelmetTypeId(input.id || input.name);

  if (machine.helmetTypes[helmetType]) {
    throw new Error("Helmet type already exists");
  }

  const hasAllStageInputs =
    typeof input.dryingStage1Seconds === "number" &&
    typeof input.dryingStage2Seconds === "number" &&
    typeof input.dryingStage3Seconds === "number";
  const derivedStages = hasAllStageInputs
    ? {
        stage1: Math.max(60, Math.round(input.dryingStage1Seconds as number)),
        stage2: Math.max(60, Math.round(input.dryingStage2Seconds as number)),
        stage3: Math.max(60, Math.round(input.dryingStage3Seconds as number))
      }
    : deriveStagesFromTotal(input.dryingSeconds);

  const dryingDurationSeconds = derivedStages.stage1 + derivedStages.stage2 + derivedStages.stage3;

  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      helmetTypes: {
        [helmetType]: {
          name: input.name.trim(),
          dryingDurationSeconds,
          dryingStage1Seconds: derivedStages.stage1,
          dryingStage2Seconds: derivedStages.stage2,
          dryingStage3Seconds: derivedStages.stage3,
          cleaningDurationSeconds: input.cleaningSeconds,
          cleaningPrice: input.cleaningPrice,
          enabled: input.enabled !== false
        }
      },
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Create helmet type", `${helmetType}:${input.name}`);
  await notifySystemRealtime("helmet-type-created", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });

  return { id: helmetType };
}

export async function updateStoringDuration(minutes: number, adminUid: string) {
  const storingDurationSeconds = Math.max(60, Math.round(minutes * 60));
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      storingDurationSeconds,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Update storing duration", `${minutes}m`);
  await notifySystemRealtime("storing-duration-updated", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

export async function updateFeedbackFormSettings(
  input: { enabled: boolean; qrImageUrl?: string | null; feedbackFormUrl?: string | null },
  adminUid: string
) {
  const feedbackFormUrl =
    typeof input.feedbackFormUrl === "string"
      ? input.feedbackFormUrl.trim()
      : typeof input.qrImageUrl === "string"
        ? input.qrImageUrl.trim()
        : "";

  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      feedbackFormEnabled: input.enabled,
      feedbackFormUrl: feedbackFormUrl || null,
      feedbackQrImageUrl: feedbackFormUrl || null,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Update feedback form config", `enabled=${input.enabled},url=${feedbackFormUrl || "none"}`);
  await notifySystemRealtime("feedback-form-updated", {
    publicTargets: PUBLIC_REALTIME_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

export async function updateOverdueChargeCap(amount: number, adminUid: string) {
  const overdueChargeCapPhp = Math.max(0, Math.round(amount));
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      overdueChargeCapPhp,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await syncRecurringChargesForOverdueSessions();
  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Update overdue charge cap", `PHP ${overdueChargeCapPhp}`);
  await notifySystemRealtime("overdue-charge-cap-updated", {
    publicTargets: PUBLIC_REALTIME_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

export async function updateOverdueChargePerCycle(amount: number, adminUid: string) {
  const overdueChargePerCyclePhp = Math.max(0, Math.round(amount));
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      overdueChargePerCyclePhp,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await syncRecurringChargesForOverdueSessions();
  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Update overdue charge per cycle", `PHP ${overdueChargePerCyclePhp}`);
  await notifySystemRealtime("overdue-charge-per-cycle-updated", {
    publicTargets: PUBLIC_REALTIME_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

export async function updateRetrievalGracePeriod(seconds: number, adminUid: string) {
  const retrievalGraceSeconds = Math.max(0, Math.round(seconds));
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      retrievalGraceSeconds,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  await syncPublicKioskViews();
  await logAdminAction(adminUid, "Update retrieval grace period", `${retrievalGraceSeconds}s`);
  await notifySystemRealtime("grace-period-updated", {
    publicTargets: PUBLIC_REALTIME_TARGETS,
    adminTargets: ADMIN_PRICE_TARGETS
  });
}

async function deleteCompletedTransactionLogDocs(queryFactory: () => FirebaseFirestore.Query) {
  let deletedCount = 0;

  while (true) {
    const snap = await queryFactory().limit(TRANSACTION_LOG_DELETE_BATCH_SIZE).get();
    if (snap.empty) {
      break;
    }

    const batch = db.batch();
    snap.docs.forEach((doc) => {
      batch.delete(doc.ref);
    });
    await batch.commit();

    deletedCount += snap.size;
    if (snap.size < TRANSACTION_LOG_DELETE_BATCH_SIZE) {
      break;
    }
  }

  return deletedCount;
}

export async function cleanupExpiredTransactionLogs(machineOverride?: MachineDoc) {
  const machine = machineOverride || (await getMachineDoc());
  const retentionDays =
    typeof machine.transactionLogRetentionDays === "number" && Number.isFinite(machine.transactionLogRetentionDays)
      ? Math.max(0, Math.round(machine.transactionLogRetentionDays))
      : DEFAULT_TRANSACTION_LOG_RETENTION_DAYS;

  if (retentionDays <= 0) {
    return {
      deletedCount: 0,
      retentionDays
    };
  }

  const cutoff = Timestamp.fromMillis(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const deletedCount = await deleteCompletedTransactionLogDocs(() =>
    db
      .collection("sessions")
      .where("machineId", "==", DEFAULT_MACHINE_ID)
      .where("status", "==", "completed")
      .where("createdAt", "<", cutoff)
      .orderBy("createdAt", "asc")
  );

  if (deletedCount > 0) {
    await notifyAdminRealtime("transaction-logs-auto-pruned", ADMIN_SESSION_TARGETS);
  }

  return {
    deletedCount,
    retentionDays
  };
}

export async function resetCompletedTransactionLogs(adminUid: string) {
  const deletedCount = await deleteCompletedTransactionLogDocs(() =>
    db
      .collection("sessions")
      .where("machineId", "==", DEFAULT_MACHINE_ID)
      .where("status", "==", "completed")
      .orderBy("createdAt", "asc")
  );

  await logAdminAction(adminUid, "Reset transaction logs", `${deletedCount} deleted`);
  await notifyAdminRealtime("transaction-logs-reset", ADMIN_SESSION_TARGETS);

  return {
    ok: true,
    deletedCount
  };
}

export async function updateTransactionLogRetentionDays(days: number, adminUid: string) {
  const transactionLogRetentionDays = Math.max(0, Math.round(days));
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      transactionLogRetentionDays,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  const cleanup = await cleanupExpiredTransactionLogs();
  await logAdminAction(
    adminUid,
    "Update transaction log retention",
    transactionLogRetentionDays > 0 ? `${transactionLogRetentionDays}d` : "keep forever"
  );
  await notifyAdminRealtime("transaction-log-retention-updated", ADMIN_ALL_TARGETS);

  return {
    ok: true,
    transactionLogRetentionDays,
    deletedCount: cleanup.deletedCount
  };
}

export async function updateAdminContactInfo(
  updates: { contactName?: string; contactPhone?: string },
  adminUid: string
) {
  const payload: Record<string, unknown> = {
    updatedAt: currentTimestamp()
  };

  if (typeof updates.contactName === "string") {
    payload.contactName = updates.contactName.trim() || "System Administrator";
  }

  if (typeof updates.contactPhone === "string") {
    payload.contactPhone = updates.contactPhone.trim() || "09123456789";
  }

  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(payload, { merge: true });
  await logAdminAction(
    adminUid,
    "Update admin contact info",
    `name=${String(payload.contactName || "unchanged")},phone=${String(payload.contactPhone || "unchanged")}`
  );
  await notifyAdminRealtime("admin-contact-updated", ["admin-account", "admin-operations", "admin-maintenance"]);
}

export async function endAdminLockerSession(service: ServiceType, locker: number, adminUid: string) {
  const session = await getActiveSessionForLocker(service, locker);
  if (!session) {
    throw new Error("No active session found");
  }

  if (shouldStopCleaningHardwareOnRetrieve(session)) {
    await queueCommand(service, locker, "stop", `admin:${adminUid}`);
  }

  await queueCommand(service, locker, "open", `admin:${adminUid}`);
  await completeLockerSession(service, locker, session, "admin-session-ended");
  await logAdminAction(adminUid, "End locker session", `${service}-${locker}`);
  return { status: "completed" };
}

async function buildDashboardData() {
  const [
    lockerView,
    sessionSnap,
    securitySnap,
    faultsSnap,
    alertsSnap,
    usersSnap,
    analytics30
  ] = await Promise.all([
    getLockerViewData(),
    db.collection("sessions").orderBy("createdAt", "desc").limit(1000).get(),
    db.collection("security_events").orderBy("createdAt", "desc").limit(50).get(),
    db.collection("faults").orderBy("createdAt", "desc").limit(50).get(),
    db.collection("alerts").orderBy("createdAt", "desc").limit(50).get(),
    db.collection("users").get(),
    getRecentAnalyticsUsage(30)
  ]);

  const now = Date.now();
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
  const previousSevenDaysAgo = now - 14 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
  const todayKey = getUtcDateKey(new Date());
  const sessions = sessionSnap.docs.map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) }));
  const completedCurrent = getSessionsCompletedBetween(sessions, sevenDaysAgo);
  const completedPrevious = getSessionsCompletedBetween(sessions, previousSevenDaysAgo, sevenDaysAgo);
  const completedThirtyDays = getSessionsCompletedBetween(sessions, thirtyDaysAgo);
  const cancelledThirtyDays = sessions.filter(
    (session) => session.status === "cancelled" && session.cancelledAt && session.cancelledAt.toMillis() >= thirtyDaysAgo
  );
  const activeSessions = sessions.filter((session) => ACTIVE_SESSION_STATUSES.includes(session.status));
  const readyToRetrieve = lockerView.lockers.filter((locker) => locker.sessionStatus === "awaiting_start" || locker.sessionStatus === "ready").length;
  const currentRevenue = completedCurrent.reduce((sum, session) => sum + session.amountPaid, 0);
  const previousRevenue = completedPrevious.reduce((sum, session) => sum + session.amountPaid, 0);
  const revenueToday =
    analytics30.serviceModeUsage.find((entry) => entry.date === todayKey)?.revenue ||
    completedCurrent
      .filter((session) => session.completedAt && getUtcDateKey(session.completedAt.toDate()) === todayKey)
      .reduce((sum, session) => sum + session.amountPaid, 0);
  const currentUtilization = Math.round((lockerView.lockerWithSessions.filter(({ session }) => !!session).length / LOCKER_LAYOUT.length) * 100);
  const repeatContacts = usersSnap.docs.filter((doc) => ((doc.data() as { totalSessions?: number }).totalSessions || 0) > 1).length;
  const activeFaults = faultsSnap.docs
    .map((doc) => mapFaultToClient(doc.id, doc.data() as FaultDoc))
    .filter((fault) => !fault.acknowledged);
  const activeAlerts = alertsSnap.docs
    .map((doc) => mapAlertToClient(doc.id, doc.data() as AlertDoc))
    .filter((alert) => alert.status === "new");
  const serviceMixEntries = [
    {
      id: "storing",
      label: "Storage",
      count: completedThirtyDays.filter((session) => session.serviceMode === "storing").length,
      revenue: completedThirtyDays.filter((session) => session.serviceMode === "storing").reduce((sum, session) => sum + session.amountPaid, 0)
    },
    {
      id: "cleaning",
      label: "Cleaning",
      count: completedThirtyDays.filter((session) => session.serviceMode === "cleaning").length,
      revenue: completedThirtyDays.filter((session) => session.serviceMode === "cleaning").reduce((sum, session) => sum + session.amountPaid, 0)
    },
    {
      id: "drying",
      label: "Drying",
      count: completedThirtyDays.filter((session) => session.serviceMode === "drying").length,
      revenue: completedThirtyDays.filter((session) => session.serviceMode === "drying").reduce((sum, session) => sum + session.amountPaid, 0)
    }
  ];

  return {
    machineStatus: buildMachineStatus(lockerView.machine, activeFaults.length, activeAlerts.length),
    lockers: lockerView.lockers,
    transactions: sessions.slice(0, 30).map((session) => mapSessionToTransaction(session.id, session)),
    metrics: {
      revenueToday,
      revenue7Days: currentRevenue,
      revenue7DaysChange:
        previousRevenue === 0 ? (currentRevenue > 0 ? 100 : 0) : Math.round(((currentRevenue - previousRevenue) / Math.max(previousRevenue, 1)) * 100),
      liveUtilization: currentUtilization,
      completedSessions: completedThirtyDays.length,
      readyToRetrieve,
      repeatContacts
    },
    revenueTrend: {
      today: buildRevenueTrendSeries(analytics30.serviceModeUsage, "today"),
      sevenDays: buildRevenueTrendSeries(analytics30.serviceModeUsage, "7days"),
      thirtyDays: buildRevenueTrendSeries(analytics30.serviceModeUsage, "30days")
    },
    serviceMix: serviceMixEntries,
    slotUtilization: LOCKER_LAYOUT.map((layout) => {
      const matchingSessions = completedThirtyDays.filter((session) => session.service === layout.service && session.locker === layout.locker);
      const liveLocker = lockerView.lockers.find((locker) => locker.id === layout.id);
      return {
        lockerId: layout.id,
        label: layout.label,
        uses: matchingSessions.length,
        active: liveLocker?.occupied === true,
        ready: liveLocker?.sessionStatus === "awaiting_start" || liveLocker?.sessionStatus === "ready",
        disabled: liveLocker?.enabled === false
      };
    }),
    completionSummary: [
      { label: "Completed", value: completedThirtyDays.length },
      { label: "Cancelled", value: cancelledThirtyDays.length },
      { label: "Active", value: activeSessions.length }
    ],
    topContacts: usersSnap.docs
      .map((doc) => {
        const data = doc.data() as { phone: string; totalSessions?: number; lastSessionAt?: FirebaseFirestore.Timestamp | null };
        return {
          phoneNumber: data.phone,
          completedUses: data.totalSessions || 0,
          lastCompletedUse: data.lastSessionAt?.toDate().toISOString() || null
        };
      })
      .sort((left, right) => right.completedUses - left.completedUses || left.phoneNumber.localeCompare(right.phoneNumber))
      .slice(0, 5),
    warnings: analytics30.warnings,
    securityEvents: securitySnap.docs.map((doc) => mapSecurityEventToClient(doc.id, doc.data() as SecurityEventDoc)),
    diagnostics: lockerView.diagnostics,
    consumables: lockerView.consumables,
    activeAlerts: activeAlerts.slice(0, 8),
    activeFaults: activeFaults.slice(0, 8)
  };
}

export async function getAdminDashboardData() {
  return buildDashboardData();
}

export async function getAdminAnalyticsData() {
  return buildDashboardData();
}

export async function getAdminOperationsData() {
  const [lockerView, faultsSnap, alertsSnap] = await Promise.all([
    getLockerViewData(),
    db.collection("faults").where("acknowledged", "==", false).get(),
    db.collection("alerts").where("status", "==", "new").get()
  ]);
  const machine = lockerView.machine;
  return {
    machineStatus: buildMachineStatus(machine, faultsSnap.size, alertsSnap.size),
    lockers: lockerView.lockers,
    services: [
      {
        id: "storing",
        name: "Storage",
        description: "Secure helmet storage service",
        price: machine.prices.storing
      },
      {
        id: "cleaning",
        name: "Cleaning",
        description: "Helmet cleaning cycle",
        price: machine.prices.cleaning
      },
      {
        id: "drying",
        name: "Drying",
        description: "Helmet drying cycle",
        price: machine.prices.drying
      }
    ],
    storingDurationSeconds: machine.storingDurationSeconds,
    overdueChargeCapPhp: machine.overdueChargeCapPhp,
    overdueChargePerCyclePhp: machine.overdueChargePerCyclePhp ?? 0,
    retrievalGraceSeconds: machine.retrievalGraceSeconds ?? RETRIEVAL_GRACE_SECONDS,
    transactionLogRetentionDays: machine.transactionLogRetentionDays ?? DEFAULT_TRANSACTION_LOG_RETENTION_DAYS,
    feedbackForm: {
      enabled: machine.feedbackFormEnabled !== false,
      url: machine.feedbackFormUrl || machine.feedbackQrImageUrl || null,
      qrImageUrl: machine.feedbackFormUrl || machine.feedbackQrImageUrl || null
    },
    helmetTypes: Object.entries(machine.helmetTypes).map(([id, config]) => ({
      id,
      name: config.name,
      dryingSeconds: config.dryingDurationSeconds,
      dryingStage1Seconds: config.dryingStage1Seconds,
      dryingStage2Seconds: config.dryingStage2Seconds,
      dryingStage3Seconds: config.dryingStage3Seconds,
      cleaningSeconds: config.cleaningDurationSeconds,
      cleaningPrice: config.cleaningPrice,
      enabled: config.enabled
    })).sort((left, right) => left.name.localeCompare(right.name))
  };
}

export async function getAdminMaintenanceData() {
  const [lockerView, faultsSnap, alertsSnap] = await Promise.all([
    getLockerViewData(),
    db.collection("faults").orderBy("createdAt", "desc").limit(50).get(),
    db.collection("alerts").where("status", "==", "new").get()
  ]);
  return {
    machineStatus: buildMachineStatus(
      lockerView.machine,
      faultsSnap.docs.filter((doc) => !(doc.data() as FaultDoc).acknowledged).length,
      alertsSnap.size
    ),
    faultLogs: faultsSnap.docs.map((doc) => mapFaultToClient(doc.id, doc.data() as FaultDoc)),
    consumables: lockerView.consumables,
    diagnostics: lockerView.diagnostics,
    lockers: lockerView.lockers
  };
}

export async function getAdminUsersData() {
  const [lockerView, usersSnap, alertsSnap, faultsSnap, sessionsSnap] = await Promise.all([
    getLockerViewData(),
    db.collection("users").get(),
    db.collection("alerts").get(),
    db.collection("faults").where("acknowledged", "==", false).get(),
    db.collection("sessions").orderBy("createdAt", "desc").limit(200).get()
  ]);

  const alertsByPhone = new Map<string, ReturnType<typeof mapAlertToClient>[]>();
  for (const doc of alertsSnap.docs) {
    const alert = doc.data() as AlertDoc;
    if (!alert.phone) {
      continue;
    }
    const existing = alertsByPhone.get(alert.phone) || [];
    existing.push(mapAlertToClient(doc.id, alert));
    alertsByPhone.set(alert.phone, existing);
  }

  const liveSlotByPhone = new Map(
    lockerView.lockers
      .filter((locker) => Boolean(locker.phoneNumber))
      .map((locker) => [locker.phoneNumber as string, locker])
  );

  const users = usersSnap.docs
    .map((doc) => {
      const data = doc.data() as {
        phone: string;
        totalSessions: number;
        lastSessionAt: FirebaseFirestore.Timestamp | null;
        activeService: ServiceType | null;
        activeLocker: number | null;
        activeStartedAt?: FirebaseFirestore.Timestamp | null;
        activeMode?: ServiceMode | null;
        openAlertCount: number;
      };
      const liveSlot = liveSlotByPhone.get(data.phone) || null;
      const activeLayout =
        liveSlot
          ? getLockerLayoutById(liveSlot.id)
          : data.activeService && data.activeLocker
            ? getLockerLayoutByService(data.activeService, data.activeLocker)
            : null;

      return {
        id: doc.id,
        phoneNumber: data.phone,
        completedUses: data.totalSessions || 0,
        lastCompletedUse: data.lastSessionAt?.toDate().toISOString() || null,
        currentLockerId: activeLayout?.id || null,
        currentMode: liveSlot?.mode || mapServiceModeToLabel(data.activeMode),
        currentStartedAt: liveSlot?.startedAt || data.activeStartedAt?.toDate().toISOString() || null,
        openAlertCount: data.openAlertCount || 0,
        complaints: alertsByPhone.get(data.phone) || []
      };
    })
      .sort((left, right) => left.phoneNumber.localeCompare(right.phoneNumber));

  for (const locker of lockerView.lockers) {
    if (!locker.phoneNumber) {
      continue;
    }

    if (users.find((user) => user.phoneNumber === locker.phoneNumber)) {
      continue;
    }

    users.push({
      id: locker.phoneNumber,
      phoneNumber: locker.phoneNumber,
      completedUses: 0,
      lastCompletedUse: null,
      currentLockerId: getLockerLayoutById(locker.id)?.id || null,
      currentMode: locker.mode,
      currentStartedAt: locker.startedAt || null,
      openAlertCount: (alertsByPhone.get(locker.phoneNumber) || []).filter((alert) => alert.status === "new").length,
      complaints: alertsByPhone.get(locker.phoneNumber) || []
    });
  }

  users.sort((left, right) => left.phoneNumber.localeCompare(right.phoneNumber));

  const recentSessions = sessionsSnap.docs.map((doc) => mapSessionToTransaction(doc.id, doc.data() as SessionDoc));
  return {
    machineStatus: buildMachineStatus(lockerView.machine, faultsSnap.size, alertsSnap.docs.filter((doc) => (doc.data() as AlertDoc).status === "new").length),
    liveSlots: lockerView.lockers,
    contacts: users,
    recentSessions
  };
}

export async function getAdminReportsData() {
  const [machine, faultsSnap, alertsSnap] = await Promise.all([
    getMachineDoc(),
    db.collection("faults").where("acknowledged", "==", false).get(),
    db.collection("alerts").orderBy("createdAt", "desc").limit(200).get()
  ]);

  const reports = alertsSnap.docs.map((doc) => mapAlertToClient(doc.id, doc.data() as AlertDoc));
  const newReportsCount = reports.filter((report) => report.status === "new").length;

  return {
    machineStatus: buildMachineStatus(machine, faultsSnap.size, newReportsCount),
    reports,
    summary: {
      total: reports.length,
      new: newReportsCount,
      acknowledged: reports.length - newReportsCount
    }
  };
}

export async function getAdminCompletedTransactionLogsData(query: CompletedTransactionLogsQuery) {
  await cleanupExpiredTransactionLogs();

  const fromTimestamp = parseDateFilterTimestamp(query.from, false);
  const toTimestamp = parseDateFilterTimestamp(query.to, true);

  let completedSessionsQuery: FirebaseFirestore.Query = db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "==", "completed")
    .orderBy("createdAt", "desc");

  if (fromTimestamp) {
    completedSessionsQuery = completedSessionsQuery.where("createdAt", ">=", fromTimestamp);
  }

  if (toTimestamp) {
    completedSessionsQuery = completedSessionsQuery.where("createdAt", "<=", toTimestamp);
  }

  const [machine, faultsSnap, alertsSnap, sessionsSnap] = await Promise.all([
    getMachineDoc(),
    db.collection("faults").where("acknowledged", "==", false).get(),
    db.collection("alerts").where("status", "==", "new").get(),
    completedSessionsQuery.get()
  ]);

  const phoneFilter = query.phone?.trim().toLowerCase() || "";
  const lockerIdFilter = query.lockerId || null;

  const transactions = sessionsSnap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) }))
    .filter((session) => query.mode === "all" || session.serviceMode === query.mode)
    .map((session) => mapSessionToTransaction(session.id, session))
    .filter((transaction) => {
      if (lockerIdFilter && transaction.lockerId !== lockerIdFilter) {
        return false;
      }

      if (phoneFilter && !transaction.phoneNumber.toLowerCase().includes(phoneFilter)) {
        return false;
      }

      return true;
    });

  const total = transactions.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const start = (page - 1) * query.pageSize;

  return {
    machineStatus: buildMachineStatus(machine, faultsSnap.size, alertsSnap.size),
    items: transactions.slice(start, start + query.pageSize),
    pagination: {
      page,
      pageSize: query.pageSize,
      total,
      totalPages
    },
    summary: buildTransactionLogSummary(transactions),
    filters: {
      mode: query.mode,
      phone: query.phone || "",
      lockerId: query.lockerId || null,
      from: query.from || null,
      to: query.to || null
    }
  };
}

function buildTransactionLogSummary(transactions: ReturnType<typeof mapSessionToTransaction>[]) {
  const totalRevenue = transactions.reduce((sum, transaction) => sum + transaction.amount, 0);
  const uniqueContacts = new Set(transactions.map((transaction) => transaction.phoneNumber).filter((phone) => phone !== "N/A")).size;
  const serviceBreakdown = ["Storage", "Cleaning", "Drying"].map((mode) => {
    const items = transactions.filter((transaction) => transaction.mode === mode);
    return {
      mode,
      count: items.length,
      revenue: items.reduce((sum, transaction) => sum + transaction.amount, 0)
    };
  });
  const lockerBreakdown = LOCKER_LAYOUT.map((layout) => {
    const items = transactions.filter((transaction) => transaction.lockerId === layout.id);
    return {
      lockerId: layout.id,
      label: layout.label,
      count: items.length,
      revenue: items.reduce((sum, transaction) => sum + transaction.amount, 0)
    };
  });
  const topLocker = [...lockerBreakdown].sort((left, right) => right.count - left.count || left.lockerId - right.lockerId)[0] || null;
  const topService = [...serviceBreakdown].sort((left, right) => right.count - left.count || left.mode.localeCompare(right.mode))[0] || null;

  return {
    totalTransactions: transactions.length,
    totalRevenue,
    averageRevenue: transactions.length > 0 ? Math.round((totalRevenue / transactions.length) * 100) / 100 : 0,
    uniqueContacts,
    topLocker,
    topService,
    serviceBreakdown,
    lockerBreakdown
  };
}

export async function getAdminCompletedTransactionLogsExportData(query: CompletedTransactionLogsExportQuery) {
  await cleanupExpiredTransactionLogs();

  const fromTimestamp = parseDateFilterTimestamp(query.from, false);
  const toTimestamp = parseDateFilterTimestamp(query.to, true);

  let completedSessionsQuery: FirebaseFirestore.Query = db
    .collection("sessions")
    .where("machineId", "==", DEFAULT_MACHINE_ID)
    .where("status", "==", "completed")
    .orderBy("createdAt", "desc");

  if (fromTimestamp) {
    completedSessionsQuery = completedSessionsQuery.where("createdAt", ">=", fromTimestamp);
  }

  if (toTimestamp) {
    completedSessionsQuery = completedSessionsQuery.where("createdAt", "<=", toTimestamp);
  }

  const sessionsSnap = await completedSessionsQuery.get();
  const phoneFilter = query.phone?.trim().toLowerCase() || "";
  const lockerIdFilter = query.lockerId || null;

  const items = sessionsSnap.docs
    .map((doc) => ({ id: doc.id, ...(doc.data() as SessionDoc) }))
    .filter((session) => query.mode === "all" || session.serviceMode === query.mode)
    .map((session) => mapSessionToTransaction(session.id, session))
    .filter((transaction) => {
      if (lockerIdFilter && transaction.lockerId !== lockerIdFilter) {
        return false;
      }

      if (phoneFilter && !transaction.phoneNumber.toLowerCase().includes(phoneFilter)) {
        return false;
      }

      return true;
    });

  return {
    items,
    summary: buildTransactionLogSummary(items),
    filters: {
      mode: query.mode,
      phone: query.phone || "",
      lockerId: query.lockerId || null,
      from: query.from || null,
      to: query.to || null
    }
  };
}

export async function getAdminAccountData() {
  const [machine, logsSnap, faultsSnap, alertsSnap] = await Promise.all([
    getMachineDoc(),
    db.collection("admin_logs").orderBy("createdAt", "desc").limit(50).get(),
    db.collection("faults").where("acknowledged", "==", false).get(),
    db.collection("alerts").where("status", "==", "new").get()
  ]);

  return {
    machineStatus: buildMachineStatus(machine, faultsSnap.size, alertsSnap.size),
    accessLogs: logsSnap.docs.map((doc) => mapAdminLogToClient(doc.id, doc.data() as AdminLogDoc)),
    contactInfo: {
      name: machine.contactName,
      phone: machine.contactPhone
    },
    systemInfo: {
      firmwareVersion: machine.firmwareVersion,
      lastUpdate: machine.updatedAt.toDate().toISOString(),
      hardwareId: machine.hardwareId
    }
  };
}

async function recordCycleVocSample(service: ServiceType, locker: number, ppm: number, sessionOverride?: StoredSession | null) {
  if (!Number.isFinite(ppm)) {
    return;
  }

  const session =
    sessionOverride === undefined
      ? await getLatestCheckoutSessionForLocker(service, locker)
      : sessionOverride;
  if (
    !session ||
    !modeUsesCleaningHardware(session.serviceMode) ||
    (session.status !== "occupied" && session.status !== "cleaning") ||
    !session.startedAt
  ) {
    return;
  }

  const now = currentTimestamp();
  const samples = Array.isArray(session.vocSamples) ? session.vocSamples : [];
  const lastSample = samples[samples.length - 1];
  const lastSampleAtMillis = typeof lastSample?.at?.toMillis === "function" ? lastSample.at.toMillis() : null;
  if (lastSampleAtMillis && now.toMillis() - lastSampleAtMillis < 2000) {
    return;
  }

  const nextSamples = [...samples, { ppm, at: now }].slice(-900);
  await db.collection("sessions").doc(session.id).set(
    {
      vocSamples: nextSamples
    },
    { merge: true }
  );
}

function getLockerLayoutBySlotOrThrow(slot: number) {
  const layout = getLockerLayoutById(slot);
  if (!layout) {
    throw new Error("Locker not found");
  }

  return layout;
}

function getLockerLayoutByServiceOrThrow(service: ServiceType, locker: number) {
  const layout = getLockerLayoutByService(service, locker);
  if (!layout) {
    throw new Error("Locker not found");
  }

  return layout;
}

function resolveDeviceTelemetryLayout(payload: { slot?: number | null; service?: ServiceType | null; locker?: number | null }) {
  if (payload.service && typeof payload.locker === "number") {
    return getLockerLayoutByServiceOrThrow(payload.service, payload.locker);
  }

  if (typeof payload.slot === "number") {
    return getLockerLayoutBySlotOrThrow(payload.slot);
  }

  return null;
}

export async function applyDeviceTelemetry(
  payload: {
    slot?: number | null;
    service?: ServiceType | null;
    locker?: number | null;
    temperature?: number | null;
    humidity?: number | null;
    gas?: number | null;
    voc?: number | null;
    VOC?: number | null;
    uv?: number | null;
    fuseTripped?: boolean | null;
    wifiConnected?: boolean | null;
    waterLevel?: number | null;
  }
) {
  const adminTargets = new Set<RealtimeTarget>();
  let lockerToRefresh: { service: ServiceType; locker: number } | null = null;
  const layout = resolveDeviceTelemetryLayout(payload);

  if (layout) {
    lockerToRefresh = { service: layout.service, locker: layout.locker };
    let activeCleaningSession: StoredSession | null | undefined;
    const getActiveCleaningSession = async () => {
      if (layout.service !== "cleaning") {
        return null;
      }

      if (activeCleaningSession === undefined) {
        activeCleaningSession = await getLatestCheckoutSessionForLocker(layout.service, layout.locker);
      }

      return activeCleaningSession;
    };

    await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, layout.service, layout.locker)).set(
      {
        lastTelemetryAt: currentTimestamp(),
        updatedAt: currentTimestamp()
      },
      { merge: true }
    );

    if (typeof payload.temperature === "number") {
      const activeSession = await getActiveCleaningSession();
      const adjustedTemperature = getDryingTemperatureReading(
        payload.temperature,
        activeSession
          ? {
              id: activeSession.id,
              serviceMode: activeSession.serviceMode,
              status: activeSession.status,
              startedAtMillis: activeSession.startedAt?.toMillis() || null,
              durationSeconds: getSessionDurationSeconds(activeSession)
            }
          : null
      );

      await updateLockerTelemetryMetric(layout.service, layout.locker, "temperature", adjustedTemperature, { silent: true });
    }

    if (typeof payload.humidity === "number") {
      await updateLockerTelemetryMetric(layout.service, layout.locker, "humidity", payload.humidity, { silent: true });
    }

    const vocReading =
      typeof payload.voc === "number"
        ? payload.voc
        : typeof payload.VOC === "number"
          ? payload.VOC
          : typeof payload.gas === "number"
            ? payload.gas
            : null;

    if (typeof vocReading === "number") {
      const activeSession = await getActiveCleaningSession();
      const adjustedVocReading = normalizeVocReadingForSession(vocReading, activeSession);

      await updateLockerTelemetryMetric(layout.service, layout.locker, "gas", adjustedVocReading, { silent: true });
      await recordCycleVocSample(layout.service, layout.locker, adjustedVocReading, activeSession);
    }

    if (typeof payload.uv === "number") {
      await updateLockerTelemetryMetric(layout.service, layout.locker, "uv", payload.uv, { silent: true });
    }

    if (typeof payload.fuseTripped === "boolean") {
      await updateLockerFuseState(layout.service, layout.locker, payload.fuseTripped, { silent: true });
    }

    adminTargets.add("admin-dashboard");
    adminTargets.add("admin-maintenance");
    adminTargets.add("admin-operations");
  }

  if (typeof payload.wifiConnected === "boolean") {
    await updateMachineMetric("wifi", payload.wifiConnected, { silent: true });
    adminTargets.add("admin-dashboard");
    adminTargets.add("admin-maintenance");
    adminTargets.add("admin-operations");
    adminTargets.add("admin-account");
  }

  if (typeof payload.waterLevel === "number") {
    await updateMachineMetric("water", payload.waterLevel, { silent: true });
    adminTargets.add("admin-dashboard");
    adminTargets.add("admin-maintenance");
    adminTargets.add("admin-operations");
    adminTargets.add("admin-account");
  }

  if (lockerToRefresh !== null) {
    await refreshLockerProjection(lockerToRefresh.service, lockerToRefresh.locker);
    await notifyPublicRealtime("device-telemetry", PUBLIC_REALTIME_TARGETS);
  }

  if (adminTargets.size > 0) {
    await notifyAdminRealtime("device-telemetry", Array.from(adminTargets));
  }

  return {
    duplicate: false
  };
}

export async function applyDeviceDoorClose(payload: { locker: number; hasLoad: number; isClosed: number }) {
  const layout = getLockerLayoutBySlotOrThrow(payload.locker);
  const hasLoad = payload.hasLoad === 1;
  const isClosed = payload.isClosed === 1;

  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, layout.service, layout.locker)).set(
    {
      helmet: hasLoad,
      door: isClosed,
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  const sessionToEnd = isClosed && !hasLoad ? await getSessionForLockerProjection(layout.service, layout.locker) : null;
  if (sessionToEnd) {
    if (shouldStopCleaningHardwareOnRetrieve(sessionToEnd)) {
      await queueCommand("cleaning", layout.locker, "stop", "device-doorclose-empty-prestop");
    }

    await completeLockerSession(layout.service, layout.locker, sessionToEnd, "device-doorclose-empty");
    return {
      duplicate: false
    };
  }

  await refreshLockerProjection(layout.service, layout.locker);
  await notifySystemRealtime("device-doorclose", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_LOCKER_CONTROL_TARGETS
  });

  return {
    duplicate: false
  };
}

export async function applyDeviceDone(slot: number) {
  const layout = getLockerLayoutBySlotOrThrow(slot);
  if (layout.service === "cleaning") {
    await completeCleaning(layout.locker);
  }

  return {
    duplicate: false
  };
}

export async function applyDeviceRetrieved(slot: number) {
  const layout = getLockerLayoutBySlotOrThrow(slot);
  const session = await getLatestCheckoutSessionForLocker(layout.service, layout.locker);

  if (session?.status === "pending_payment" && session.amountPaid < session.amountDue) {
    await refreshLockerProjection(layout.service, layout.locker);
    await notifySystemRealtime("locker-retrieval-payment-required", {
      publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
      adminTargets: ADMIN_SESSION_TARGETS
    });
    return {
      duplicate: false
    };
  }

  if (!session) {
    await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, layout.service, layout.locker)).set(
      {
        occupied: false,
        currentSessionId: null,
        mode: null,
        helmet: false,
        remainingSeconds: 0,
        updatedAt: currentTimestamp()
      },
      { merge: true }
    );
    await refreshPublicKioskView(layout.service, layout.locker);
    await notifySystemRealtime("locker-retrieved", {
      publicTargets: PUBLIC_REALTIME_TARGETS,
      adminTargets: ADMIN_SESSION_TARGETS
    });
    return {
      duplicate: false
    };
  }

  if (!ACTIVE_SESSION_STATUSES.includes(session.status)) {
    await refreshPublicKioskView(layout.service, layout.locker);
    return {
      duplicate: false
    };
  }

  await completeLockerSession(layout.service, layout.locker, session, "locker-retrieved");

  return {
    duplicate: false
  };
}

export async function completeCleaning(locker: number) {
  const session = await getLatestCheckoutSessionForLocker("cleaning", locker);
  if (!session) {
    return;
  }

  await refreshLockerProjection("cleaning", locker);
  await notifySystemRealtime("cleaning-complete", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ADMIN_SESSION_TARGETS
  });
}

async function updateLockerTelemetryMetric(
  service: ServiceType,
  locker: number,
  field: "temperature" | "humidity" | "gas" | "uv",
  value: number,
  options: { silent?: boolean } = {}
) {
  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).set(
    {
      [field]: value,
      lastTelemetryAt: currentTimestamp(),
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  if (options.silent) {
    return;
  }
  await refreshLockerProjection(service, locker);
  await notifySystemRealtime("cleaning-metric", {
    publicTargets: PUBLIC_LOCKER_DETAIL_TARGETS,
    adminTargets: ["admin-dashboard", "admin-maintenance", "admin-operations"]
  });
}

async function updateLockerFuseState(service: ServiceType, locker: number, tripped: boolean, options: { silent?: boolean } = {}) {
  const existingLocker = await getLockerDoc(service, locker);

  await db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, service, locker)).set(
    {
      fuse: tripped,
      lastTelemetryAt: currentTimestamp(),
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );

  if (tripped && !existingLocker?.fuse) {
    await createFault({
      service,
      locker,
      type: "TCO Trip",
      message: `Thermal fuse triggered on ${service} locker ${locker}`
    });
  }

  if (options.silent) {
    return;
  }

  await refreshLockerProjection(service, locker);
  await notifyAdminRealtime("fuse-state", ADMIN_FAULT_TARGETS);
}

export async function updateMachineMetric(field: "wifi" | "water", value: boolean | number, options: { silent?: boolean } = {}) {
  const normalizedValue = field === "water" && typeof value === "number" ? (value > 0 ? 1 : 0) : value;
  await db.collection("machines").doc(DEFAULT_MACHINE_ID).set(
    {
      [field]: normalizedValue,
      lastMachineTelemetryAt: currentTimestamp(),
      updatedAt: currentTimestamp()
    },
    { merge: true }
  );
  if (options.silent) {
    return;
  }
  await notifyAdminRealtime("machine-metric", ADMIN_MACHINE_TARGETS);
}
