import { DEFAULT_OVERDUE_CHARGE_CAP_PHP, type ServiceMode, type ServiceType, type SessionStatus } from "../domain/layout.js";

export type SessionLifecycleSnapshot = {
  service: ServiceType;
  serviceMode: ServiceMode;
  status: SessionStatus;
  amountDue: number;
  amountPaid: number;
  recurringChargeAmount?: number;
  startedAtMillis: number | null;
  readyAtMillis: number | null;
  createdAtMillis: number;
  paidAtMillis: number | null;
  resumeStatus?: SessionStatus | null;
};

type NormalizeLifecycleOptions = {
  durationSeconds: number;
  nowMillis: number;
  retrievalGraceSeconds: number;
  overdueChargeCapPhp?: number;
  overdueChargePerCyclePhp?: number;
};

type NormalizeLifecycleResult = {
  changed: boolean;
  session: SessionLifecycleSnapshot;
  updates: Partial<{
    status: SessionStatus;
    amountDue: number;
    recurringChargeAmount: number;
    readyAtMillis: number;
    resumeStatus: SessionStatus | null;
  }>;
};

export function isStorageLifecycleSession(session: Pick<SessionLifecycleSnapshot, "service" | "serviceMode">) {
  return session.serviceMode === "storing" || session.service === "storing";
}

function isReadyLifecycleStatus(status: SessionStatus | null | undefined) {
  return status === "ready" || status === "retrieval_open";
}

function usesReadyRetrievalLifecycle(
  session: Pick<SessionLifecycleSnapshot, "service" | "serviceMode" | "status" | "readyAtMillis" | "resumeStatus">
) {
  return (
    isReadyLifecycleStatus(session.status) ||
    isReadyLifecycleStatus(session.resumeStatus) ||
    (!isStorageLifecycleSession(session) && typeof session.readyAtMillis === "number")
  );
}

export function isRecurringResumeStatus(status: SessionStatus | null | undefined) {
  return status === "occupied" || status === "ready" || status === "retrieval_open";
}

export function getDefaultRecurringResumeStatus(
  session: Pick<SessionLifecycleSnapshot, "service" | "serviceMode" | "status" | "readyAtMillis" | "resumeStatus">
): SessionStatus {
  return usesReadyRetrievalLifecycle(session) ? "ready" : "occupied";
}

export function getRecurringResumeStatus(
  session: Pick<SessionLifecycleSnapshot, "service" | "serviceMode" | "status" | "readyAtMillis" | "resumeStatus">
): SessionStatus {
  return isRecurringResumeStatus(session.resumeStatus) ? session.resumeStatus : getDefaultRecurringResumeStatus(session);
}

export function getRecurringGraceSeconds(
  session: Pick<SessionLifecycleSnapshot, "service" | "serviceMode">,
  retrievalGraceSeconds: number
) {
  void session;
  return retrievalGraceSeconds;
}

export function getRecurringChargeAmount(session: Pick<SessionLifecycleSnapshot, "amountDue" | "recurringChargeAmount">) {
  if (
    typeof session.recurringChargeAmount === "number" &&
    Number.isFinite(session.recurringChargeAmount) &&
    session.recurringChargeAmount > 0
  ) {
    return session.recurringChargeAmount;
  }

  return Math.max(0, session.amountDue);
}

export function getSessionServiceEndsAtMillis(
  session: Pick<SessionLifecycleSnapshot, "startedAtMillis">,
  durationSeconds: number
) {
  if (!session.startedAtMillis || durationSeconds <= 0) {
    return null;
  }

  return session.startedAtMillis + durationSeconds * 1000;
}

function normalizeLegacyCleaningRuntime(session: SessionLifecycleSnapshot): NormalizeLifecycleResult {
  if (session.service !== "cleaning" || session.status !== "cleaning") {
    return {
      changed: false,
      session,
      updates: {}
    };
  }

  return {
    changed: true,
    session: {
      ...session,
      status: "occupied"
    },
    updates: {
      status: "occupied"
    }
  };
}

export function getRecurringBillingStartMillis(
  session: SessionLifecycleSnapshot,
  durationSeconds: number
) {
  const serviceEndMillis = getSessionServiceEndsAtMillis(session, durationSeconds);
  if (usesReadyRetrievalLifecycle(session)) {
    return session.readyAtMillis || serviceEndMillis || session.createdAtMillis;
  }

  return serviceEndMillis;
}

export function getRecurringOverdueCycles(
  session: SessionLifecycleSnapshot,
  durationSeconds: number,
  nowMillis: number,
  retrievalGraceSeconds: number
) {
  const billingStartMillis = getRecurringBillingStartMillis(session, durationSeconds);
  if (!billingStartMillis || durationSeconds <= 0) {
    return 0;
  }

  const graceSeconds = getRecurringGraceSeconds(session, retrievalGraceSeconds);
  const elapsedSinceBillingStartMillis = nowMillis - billingStartMillis;
  if (elapsedSinceBillingStartMillis < graceSeconds * 1000) {
    return 0;
  }

  const elapsedSinceBillingStartSeconds = Math.max(0, Math.floor(elapsedSinceBillingStartMillis / 1000));
  return 1 + Math.floor((elapsedSinceBillingStartSeconds - graceSeconds) / durationSeconds);
}

function isSessionEligibleForRecurringCharges(session: SessionLifecycleSnapshot) {
  if (session.status === "awaiting_start") {
    return false;
  }

  const resumeStatus = getRecurringResumeStatus(session);
  if (usesReadyRetrievalLifecycle(session)) {
    return isReadyLifecycleStatus(session.status) || (session.status === "pending_payment" && isReadyLifecycleStatus(resumeStatus));
  }

  if (!session.startedAtMillis) {
    return false;
  }

  return (
    session.status === "occupied" ||
    session.status === "cleaning" ||
    (session.status === "pending_payment" && resumeStatus === "occupied")
  );
}

export function normalizeSessionLifecycle(
  session: SessionLifecycleSnapshot,
  options: NormalizeLifecycleOptions
): NormalizeLifecycleResult {
  const durationSeconds = Math.max(60, options.durationSeconds);
  const normalizedLegacyRuntime = normalizeLegacyCleaningRuntime(session);
  let nextSession = normalizedLegacyRuntime.session;

  let changed = normalizedLegacyRuntime.changed;
  const updates: NormalizeLifecycleResult["updates"] = {
    ...normalizedLegacyRuntime.updates
  };

  if (usesReadyRetrievalLifecycle(nextSession) && !nextSession.readyAtMillis) {
    const fallbackReadyAtMillis = getRecurringBillingStartMillis(nextSession, durationSeconds);
    if (fallbackReadyAtMillis) {
      nextSession = {
        ...nextSession,
        readyAtMillis: fallbackReadyAtMillis
      };
      updates.readyAtMillis = fallbackReadyAtMillis;
      changed = true;
    }
  }

  if (!isSessionEligibleForRecurringCharges(nextSession)) {
    return {
      changed,
      session: nextSession,
      updates
    };
  }

  const recurringChargeAmount = getRecurringChargeAmount(nextSession);
  if (recurringChargeAmount <= 0) {
    return {
      changed,
      session: nextSession,
      updates
    };
  }

  const overdueCycles = getRecurringOverdueCycles(nextSession, durationSeconds, options.nowMillis, options.retrievalGraceSeconds);
  const overdueChargeCapPhp =
    typeof options.overdueChargeCapPhp === "number" && Number.isFinite(options.overdueChargeCapPhp)
      ? Math.max(0, options.overdueChargeCapPhp)
      : DEFAULT_OVERDUE_CHARGE_CAP_PHP;
  const overdueCycleCharge =
    typeof options.overdueChargePerCyclePhp === "number" &&
    Number.isFinite(options.overdueChargePerCyclePhp) &&
    options.overdueChargePerCyclePhp > 0
      ? options.overdueChargePerCyclePhp
      : recurringChargeAmount;
  const overdueCharge = Math.min(overdueCycles * overdueCycleCharge, overdueChargeCapPhp);
  const requiredAmountDue = recurringChargeAmount + overdueCharge;
  const resumeStatus = getRecurringResumeStatus(nextSession);
  const shouldRequirePayment = requiredAmountDue > nextSession.amountPaid;
  let normalizedSession = nextSession;

  if (nextSession.recurringChargeAmount !== recurringChargeAmount) {
    normalizedSession = {
      ...normalizedSession,
      recurringChargeAmount
    };
    updates.recurringChargeAmount = recurringChargeAmount;
    changed = true;
  }

  if (requiredAmountDue !== nextSession.amountDue) {
    normalizedSession = {
      ...normalizedSession,
      amountDue: requiredAmountDue
    };
    updates.amountDue = requiredAmountDue;
    changed = true;
  }

  if (shouldRequirePayment) {
    if (normalizedSession.status !== "pending_payment") {
      normalizedSession = {
        ...normalizedSession,
        status: "pending_payment",
        resumeStatus
      };
      updates.status = "pending_payment";
      updates.resumeStatus = resumeStatus;
      changed = true;
    } else if (normalizedSession.resumeStatus !== resumeStatus) {
      normalizedSession = {
        ...normalizedSession,
        resumeStatus
      };
      updates.resumeStatus = resumeStatus;
      changed = true;
    }
  } else if (normalizedSession.status === "pending_payment" && normalizedSession.resumeStatus) {
    const resumedStatus = normalizedSession.resumeStatus;
    normalizedSession = {
      ...normalizedSession,
      status: resumedStatus,
      resumeStatus: null
    };
    updates.status = resumedStatus;
    updates.resumeStatus = null;
    changed = true;
  }

  return {
    changed,
    session: normalizedSession,
    updates
  };
}
