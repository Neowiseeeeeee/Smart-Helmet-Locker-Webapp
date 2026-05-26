import type { Response } from "express";
import { FieldValue, Timestamp, db } from "../firebase/admin.js";

export type RealtimeScope = "public" | "admin";
export type RealtimeTarget =
  | "public-lockers"
  | "locker-detail"
  | "alerts"
  | "admin-dashboard"
  | "admin-analytics"
  | "admin-operations"
  | "admin-maintenance"
  | "admin-users"
  | "admin-reports"
  | "admin-logs"
  | "admin-account";

type RealtimeChannelDoc = {
  scope: RealtimeScope;
  version?: number;
  targets?: RealtimeTarget[];
  source?: string;
  updatedAt?: FirebaseFirestore.Timestamp;
};

type RealtimeChange = {
  scope: RealtimeScope;
  targets: RealtimeTarget[];
  source: string;
};

const REALTIME_COLLECTION = "realtime_channels";
const SSE_RETRY_MS = 1500;
const SSE_HEARTBEAT_MS = 25000;

function normalizeTargets(targets: RealtimeTarget[]) {
  return [...new Set(targets)];
}

function normalizeSource(source: string) {
  return source.trim().replace(/\s+/g, " ").slice(0, 80) || "system";
}

function writeSse(response: Response, event: string, payload: unknown) {
  response.write(`event: ${event}\n`);
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function mapChannelPayload(scope: RealtimeScope, data: Partial<RealtimeChannelDoc> | undefined) {
  return {
    scope,
    version: typeof data?.version === "number" ? data.version : 0,
    targets: Array.isArray(data?.targets) ? normalizeTargets(data.targets) : [],
    updatedAt: data?.updatedAt?.toDate().toISOString() || new Date().toISOString()
  };
}

export async function publishRealtimeChanges(changes: RealtimeChange[]) {
  const deduped = new Map<RealtimeScope, RealtimeChange>();

  for (const change of changes) {
    const existing = deduped.get(change.scope);
    if (existing) {
      deduped.set(change.scope, {
        scope: change.scope,
        targets: normalizeTargets([...existing.targets, ...change.targets]),
        source: normalizeSource(change.source)
      });
      continue;
    }

    deduped.set(change.scope, {
      scope: change.scope,
      targets: normalizeTargets(change.targets),
      source: normalizeSource(change.source)
    });
  }

  await Promise.all(
    [...deduped.values()].map((change) =>
      db.collection(REALTIME_COLLECTION).doc(change.scope).set(
        {
          scope: change.scope,
          version: FieldValue.increment(1),
          targets: change.targets,
          source: change.source,
          updatedAt: Timestamp.now()
        },
        { merge: true }
      )
    )
  );
}

export function openRealtimeStream(response: Response, scope: RealtimeScope) {
  response.status(200);
  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  if (typeof response.flushHeaders === "function") {
    response.flushHeaders();
  }

  response.write(`retry: ${SSE_RETRY_MS}\n\n`);
  writeSse(response, "ready", {
    scope,
    connectedAt: new Date().toISOString()
  });

  const channelRef = db.collection(REALTIME_COLLECTION).doc(scope);
  const unsubscribe = channelRef.onSnapshot(
    (snapshot) => {
      const payload = mapChannelPayload(scope, snapshot.data() as Partial<RealtimeChannelDoc> | undefined);
      writeSse(response, "update", payload);
    },
    (error) => {
      console.error("[realtime] stream error", scope, error);
      writeSse(response, "error", {
        scope,
        message: "stream_unavailable"
      });
      response.end();
    }
  );

  const heartbeat = setInterval(() => {
    response.write(`: keepalive ${Date.now()}\n\n`);
  }, SSE_HEARTBEAT_MS);

  let closed = false;
  return () => {
    if (closed) {
      return;
    }
    closed = true;
    clearInterval(heartbeat);
    unsubscribe();
  };
}
