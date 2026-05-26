import { z } from "zod";
import { db, Timestamp } from "../lib/firebase.js";
import { deserializeJsonFirestoreValue } from "../infrastructure/json/jsonFirestore.js";

const syncEventSchema = z.object({
  id: z.string().min(1).max(200),
  collection: z.string().min(1).max(120).regex(/^[A-Za-z0-9._-]+$/),
  docId: z.string().min(1).max(300),
  operation: z.enum(["set", "delete"]),
  data: z.unknown().optional(),
  createdAt: z.string().optional(),
  sequence: z.number().optional()
});

const syncBatchSchema = z.object({
  events: z.array(syncEventSchema).max(500)
});

function assertSyncSecret(provided: string | null | undefined) {
  const expected = (process.env.SYNC_SHARED_SECRET || "").trim();
  if (!expected) {
    throw new Error("Cloud sync endpoint is not configured");
  }

  if (provided !== expected) {
    throw new Error("Invalid sync secret");
  }
}

export function parseSyncBatch(payload: unknown) {
  return syncBatchSchema.parse(payload || {});
}

export async function applySyncBatch(payload: unknown, providedSecret: string | null | undefined) {
  assertSyncSecret(providedSecret);
  const batch = parseSyncBatch(payload);
  const applied: string[] = [];
  const skipped: string[] = [];

  for (const event of batch.events) {
    const syncEventRef = db.collection("sync_events").doc(event.id);
    const targetRef = db.collection(event.collection).doc(event.docId);

    const result = await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(syncEventRef);
      if (existing.exists) {
        return "skipped";
      }

      if (event.operation === "delete") {
        transaction.delete(targetRef);
      } else {
        transaction.set(targetRef, deserializeJsonFirestoreValue(event.data || {}) as FirebaseFirestore.DocumentData);
      }

      transaction.set(syncEventRef, {
        collection: event.collection,
        docId: event.docId,
        operation: event.operation,
        createdAt: event.createdAt || null,
        sequence: event.sequence || null,
        processedAt: Timestamp.now()
      });

      return "applied";
    });

    if (result === "applied") {
      applied.push(event.id);
    } else {
      skipped.push(event.id);
    }
  }

  return {
    ok: true,
    received: batch.events.length,
    applied,
    skipped
  };
}

