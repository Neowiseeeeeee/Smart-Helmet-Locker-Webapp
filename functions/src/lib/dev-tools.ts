import type { ServiceMode, ServiceType, SessionStatus } from "../domain/layout.js";

export type SkipAnchor = "startedAt" | "readyAt";
export type SkipEffect = "service-reduced" | "overdue-increased";

export type DevToolsSessionSnapshot = {
  service: ServiceType;
  serviceMode: ServiceMode;
  status: SessionStatus;
  startedAtMillis: number | null;
  readyAtMillis: number | null;
  resumeStatus?: SessionStatus | null;
};

function isStorageFlow(session: Pick<DevToolsSessionSnapshot, "service" | "serviceMode">) {
  return session.serviceMode === "storing" || session.service === "storing";
}

export function resolveSkipAnchor(session: DevToolsSessionSnapshot): { anchor: SkipAnchor | null; effect: SkipEffect } {
  if (session.status === "ready" || session.status === "retrieval_open") {
    if (session.readyAtMillis) {
      return { anchor: "readyAt", effect: "overdue-increased" };
    }

    if (session.startedAtMillis) {
      return { anchor: "startedAt", effect: "overdue-increased" };
    }

    return { anchor: null, effect: "overdue-increased" };
  }

  if (session.status === "pending_payment") {
    const resumeStatus = session.resumeStatus || null;
    const retrievalLike = resumeStatus === "ready" || resumeStatus === "retrieval_open";
    if (retrievalLike) {
      if (session.readyAtMillis) {
        return { anchor: "readyAt", effect: "overdue-increased" };
      }

      if (session.startedAtMillis) {
        return { anchor: "startedAt", effect: "overdue-increased" };
      }

      return { anchor: null, effect: "overdue-increased" };
    }

    if (isStorageFlow(session)) {
      if (session.startedAtMillis) {
        return { anchor: "startedAt", effect: "overdue-increased" };
      }

      return { anchor: null, effect: "overdue-increased" };
    }

    if (session.startedAtMillis) {
      return { anchor: "startedAt", effect: "service-reduced" };
    }

    return { anchor: null, effect: "service-reduced" };
  }

  if (session.status === "occupied" || session.status === "cleaning") {
    if (session.startedAtMillis) {
      return { anchor: "startedAt", effect: "service-reduced" };
    }

    return { anchor: null, effect: "service-reduced" };
  }

  if (session.startedAtMillis) {
    return { anchor: "startedAt", effect: "service-reduced" };
  }

  if (session.readyAtMillis) {
    return { anchor: "readyAt", effect: "overdue-increased" };
  }

  return { anchor: null, effect: "service-reduced" };
}

export function hasSkippableTimingAnchor(session: DevToolsSessionSnapshot) {
  const { anchor } = resolveSkipAnchor(session);
  if (!anchor) {
    return false;
  }

  return anchor === "startedAt" ? !!session.startedAtMillis : !!session.readyAtMillis;
}
