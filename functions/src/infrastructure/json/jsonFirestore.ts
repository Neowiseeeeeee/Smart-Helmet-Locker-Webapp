import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Timestamp } from "firebase-admin/firestore";

type JsonRecord = Record<string, unknown>;
type JsonTable = Record<string, JsonRecord>;
type QueryOperator = "==" | "in" | ">=" | "<=" | ">" | "<";
type SortDirection = "asc" | "desc";
type WriteOperation =
  | { type: "set"; ref: JsonDocumentReference; data: unknown; options?: { merge?: boolean } }
  | { type: "update"; ref: JsonDocumentReference; data: unknown }
  | { type: "delete"; ref: JsonDocumentReference };

export type JsonSyncOperation = "set" | "delete";

export type JsonSyncEvent = {
  id: string;
  collection: string;
  docId: string;
  operation: JsonSyncOperation;
  data?: unknown;
  createdAt: string;
  sequence: number;
};

type SerializedTimestamp = {
  __helmerryType: "timestamp";
  millis: number;
};

type IncrementSentinel = {
  __helmerryFieldValue: "increment";
  operand: number;
};

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), ".data", "helmerry");
const FIELD_VALUE_INCREMENT = "increment";

export const JsonFieldValue = {
  increment(operand: number): IncrementSentinel {
    return {
      __helmerryFieldValue: FIELD_VALUE_INCREMENT,
      operand
    };
  }
};

function isPlainObject(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is FirebaseFirestore.Timestamp {
  return Boolean(
    value &&
      typeof value === "object" &&
      "toMillis" in value &&
      typeof (value as { toMillis?: unknown }).toMillis === "function" &&
      "toDate" in value &&
      typeof (value as { toDate?: unknown }).toDate === "function"
  );
}

function isSerializedTimestamp(value: unknown): value is SerializedTimestamp {
  return isPlainObject(value) && value.__helmerryType === "timestamp" && typeof value.millis === "number";
}

function isIncrementSentinel(value: unknown): value is IncrementSentinel {
  return isPlainObject(value) && value.__helmerryFieldValue === FIELD_VALUE_INCREMENT && typeof value.operand === "number";
}

export function serializeJsonFirestoreValue(value: unknown): unknown {
  if (isTimestamp(value)) {
    return {
      __helmerryType: "timestamp",
      millis: value.toMillis()
    } satisfies SerializedTimestamp;
  }

  if (Array.isArray(value)) {
    return value.map((item) => serializeJsonFirestoreValue(item));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeJsonFirestoreValue(item)]));
  }

  return value;
}

export function deserializeJsonFirestoreValue(value: unknown): unknown {
  if (isSerializedTimestamp(value)) {
    return Timestamp.fromMillis(value.millis);
  }

  if (Array.isArray(value)) {
    return value.map((item) => deserializeJsonFirestoreValue(item));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deserializeJsonFirestoreValue(item)]));
  }

  return value;
}

function cloneFirestoreValue<T>(value: T): T {
  return deserializeJsonFirestoreValue(serializeJsonFirestoreValue(value)) as T;
}

function getNestedValue(source: JsonRecord, fieldPath: string) {
  return fieldPath.split(".").reduce<unknown>((value, part) => {
    if (!isPlainObject(value)) {
      return undefined;
    }

    return value[part];
  }, source);
}

function comparableValue(value: unknown): string | number | boolean | null | undefined {
  if (isTimestamp(value)) {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean" || value === null || value === undefined) {
    return value;
  }

  return JSON.stringify(serializeJsonFirestoreValue(value));
}

function valuesEqual(left: unknown, right: unknown) {
  return comparableValue(left) === comparableValue(right);
}

function compareValues(left: unknown, right: unknown) {
  const leftValue = comparableValue(left);
  const rightValue = comparableValue(right);

  if (leftValue === rightValue) {
    return 0;
  }

  if (leftValue === null || leftValue === undefined) {
    return -1;
  }

  if (rightValue === null || rightValue === undefined) {
    return 1;
  }

  return leftValue > rightValue ? 1 : -1;
}

function matchesWhere(value: unknown, operator: QueryOperator, expected: unknown) {
  if (operator === "==") {
    return valuesEqual(value, expected);
  }

  if (operator === "in") {
    return Array.isArray(expected) && expected.some((item) => valuesEqual(value, item));
  }

  if (operator === ">=") {
    return compareValues(value, expected) >= 0;
  }

  if (operator === "<=") {
    return compareValues(value, expected) <= 0;
  }

  if (operator === ">") {
    return compareValues(value, expected) > 0;
  }

  return compareValues(value, expected) < 0;
}

function mergeFirestoreData(existing: JsonRecord, updates: JsonRecord): JsonRecord {
  const result: JsonRecord = { ...existing };

  for (const [key, value] of Object.entries(updates)) {
    if (isIncrementSentinel(value)) {
      const current = typeof result[key] === "number" ? result[key] : 0;
      result[key] = current + value.operand;
      continue;
    }

    if (isPlainObject(value) && isPlainObject(result[key]) && !isSerializedTimestamp(value)) {
      result[key] = mergeFirestoreData(result[key] as JsonRecord, value);
      continue;
    }

    result[key] = cloneFirestoreValue(value);
  }

  return result;
}

function replaceFirestoreData(value: unknown): JsonRecord {
  if (!isPlainObject(value)) {
    throw new Error("Firestore document data must be an object");
  }

  return cloneFirestoreValue(value);
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  if (!existsSync(filePath)) {
    return fallback;
  }

  const raw = await readFile(filePath, "utf8");
  if (!raw.trim()) {
    return fallback;
  }

  return JSON.parse(raw) as T;
}

async function writeJsonFileAtomic(filePath: string, value: unknown) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tempPath, filePath);
}

function sanitizeFileName(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export class JsonDocumentSnapshot {
  constructor(
    readonly ref: JsonDocumentReference,
    private readonly payload: JsonRecord | null
  ) {}

  get id() {
    return this.ref.id;
  }

  get exists() {
    return this.payload !== null;
  }

  data() {
    return this.payload === null ? undefined : cloneFirestoreValue(this.payload);
  }
}

export class JsonQueryDocumentSnapshot extends JsonDocumentSnapshot {
  data() {
    return super.data() as JsonRecord;
  }
}

export class JsonQuerySnapshot {
  readonly docs: JsonQueryDocumentSnapshot[];

  constructor(docs: JsonQueryDocumentSnapshot[]) {
    this.docs = docs;
  }

  get empty() {
    return this.docs.length === 0;
  }

  get size() {
    return this.docs.length;
  }

  forEach(callback: (snapshot: JsonQueryDocumentSnapshot) => void) {
    this.docs.forEach(callback);
  }
}

export class JsonDocumentReference {
  constructor(
    private readonly store: JsonFirestore,
    readonly collectionName: string,
    readonly id: string
  ) {}

  get path() {
    return `${this.collectionName}/${this.id}`;
  }

  async get() {
    const doc = await this.store.readDocument(this.collectionName, this.id);
    return new JsonDocumentSnapshot(this, doc);
  }

  async set(data: unknown, options?: { merge?: boolean }) {
    await this.store.commitOperations([
      {
        type: "set",
        ref: this,
        data,
        options
      }
    ]);
  }

  async update(data: unknown) {
    await this.store.commitOperations([
      {
        type: "update",
        ref: this,
        data
      }
    ]);
  }

  async delete() {
    await this.store.commitOperations([
      {
        type: "delete",
        ref: this
      }
    ]);
  }

  onSnapshot(
    onNext: (snapshot: JsonDocumentSnapshot) => void,
    onError?: (error: Error) => void
  ) {
    let closed = false;
    let lastPayload = "";

    const emit = async () => {
      if (closed) {
        return;
      }

      try {
        const snapshot = await this.get();
        const payload = JSON.stringify(serializeJsonFirestoreValue(snapshot.data() || null));
        if (payload === lastPayload) {
          return;
        }

        lastPayload = payload;
        onNext(snapshot);
      } catch (error) {
        if (onError) {
          onError(error instanceof Error ? error : new Error("JSON snapshot listener failed"));
        }
      }
    };

    void emit();
    const interval = setInterval(() => {
      void emit();
    }, 1000);

    if (typeof interval.unref === "function") {
      interval.unref();
    }

    return () => {
      closed = true;
      clearInterval(interval);
    };
  }
}

export class JsonQuery {
  constructor(
    protected readonly store: JsonFirestore,
    protected readonly collectionName: string,
    private readonly filters: Array<{ field: string; operator: QueryOperator; value: unknown }> = [],
    private readonly sorters: Array<{ field: string; direction: SortDirection }> = [],
    private readonly limitCount: number | null = null
  ) {}

  where(field: string, operator: QueryOperator, value: unknown) {
    return new JsonQuery(this.store, this.collectionName, [...this.filters, { field, operator, value }], this.sorters, this.limitCount);
  }

  orderBy(field: string, direction: SortDirection = "asc") {
    return new JsonQuery(this.store, this.collectionName, this.filters, [...this.sorters, { field, direction }], this.limitCount);
  }

  limit(limitCount: number) {
    return new JsonQuery(this.store, this.collectionName, this.filters, this.sorters, limitCount);
  }

  async get() {
    return this.store.queryDocuments(this.collectionName, this.filters, this.sorters, this.limitCount);
  }
}

export class JsonCollectionReference extends JsonQuery {
  constructor(store: JsonFirestore, readonly id: string) {
    super(store, id);
  }

  doc(id?: string) {
    return new JsonDocumentReference(this.store, this.id, id || randomUUID().replace(/-/g, ""));
  }

  async add(data: unknown) {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

export class JsonWriteBatch {
  private readonly operations: WriteOperation[] = [];

  constructor(private readonly store: JsonFirestore) {}

  set(ref: JsonDocumentReference, data: unknown, options?: { merge?: boolean }) {
    this.operations.push({ type: "set", ref, data, options });
    return this;
  }

  update(ref: JsonDocumentReference, data: unknown) {
    this.operations.push({ type: "update", ref, data });
    return this;
  }

  delete(ref: JsonDocumentReference) {
    this.operations.push({ type: "delete", ref });
    return this;
  }

  async commit() {
    await this.store.commitOperations(this.operations);
  }
}

export class JsonTransaction {
  private readonly operations: WriteOperation[] = [];

  constructor(private readonly store: JsonFirestore) {}

  async get(target: JsonDocumentReference | JsonQuery) {
    if (target instanceof JsonDocumentReference) {
      const doc = await this.store.readDocument(target.collectionName, target.id);
      return new JsonDocumentSnapshot(target, doc);
    }

    return target.get();
  }

  set(ref: JsonDocumentReference, data: unknown, options?: { merge?: boolean }) {
    this.operations.push({ type: "set", ref, data, options });
    return this;
  }

  update(ref: JsonDocumentReference, data: unknown) {
    this.operations.push({ type: "update", ref, data });
    return this;
  }

  delete(ref: JsonDocumentReference) {
    this.operations.push({ type: "delete", ref });
    return this;
  }

  consumeOperations() {
    return [...this.operations];
  }
}

export class JsonFirestore {
  readonly dataDir: string;
  private readonly tableCache = new Map<string, JsonTable>();
  private writeQueue = Promise.resolve();
  private sequence = Date.now() * 1000;

  constructor(dataDir = process.env.HELMERRY_DATA_DIR || DEFAULT_DATA_DIR) {
    this.dataDir = dataDir;
  }

  collection(name: string) {
    return new JsonCollectionReference(this, name);
  }

  batch() {
    return new JsonWriteBatch(this);
  }

  async runTransaction<T>(callback: (transaction: JsonTransaction) => Promise<T> | T): Promise<T> {
    return this.enqueueWrite(async () => {
      const transaction = new JsonTransaction(this);
      const result = await callback(transaction);
      await this.applyOperations(transaction.consumeOperations(), true);
      return result;
    });
  }

  async readDocument(collectionName: string, docId: string) {
    const table = await this.loadTable(collectionName);
    const doc = table[docId];
    return doc ? cloneFirestoreValue(doc) : null;
  }

  async queryDocuments(
    collectionName: string,
    filters: Array<{ field: string; operator: QueryOperator; value: unknown }>,
    sorters: Array<{ field: string; direction: SortDirection }>,
    limitCount: number | null
  ) {
    const table = await this.loadTable(collectionName);
    let docs = Object.entries(table).map(([id, data]) => ({
      id,
      data
    }));

    for (const filter of filters) {
      docs = docs.filter((doc) => matchesWhere(getNestedValue(doc.data, filter.field), filter.operator, filter.value));
    }

    for (const sorter of [...sorters].reverse()) {
      docs = docs.sort((left, right) => {
        const comparison = compareValues(getNestedValue(left.data, sorter.field), getNestedValue(right.data, sorter.field));
        const direction = sorter.direction === "desc" ? -1 : 1;
        if (comparison === 0) {
          return left.id.localeCompare(right.id) * direction;
        }

        return comparison * direction;
      });
    }

    if (typeof limitCount === "number") {
      docs = docs.slice(0, limitCount);
    }

    return new JsonQuerySnapshot(
      docs.map((doc) => new JsonQueryDocumentSnapshot(new JsonDocumentReference(this, collectionName, doc.id), cloneFirestoreValue(doc.data)))
    );
  }

  async commitOperations(operations: WriteOperation[]) {
    await this.enqueueWrite(() => this.applyOperations(operations, true));
  }

  async getPendingSyncEvents(maxEvents = 100): Promise<JsonSyncEvent[]> {
    const collections = await this.listEventCollections("pending");
    const events: JsonSyncEvent[] = [];

    for (const collectionName of collections) {
      events.push(...(await this.readEventFile("pending", collectionName)));
    }

    return events.sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id)).slice(0, maxEvents);
  }

  async markSyncEventsSynced(events: JsonSyncEvent[]) {
    if (events.length === 0) {
      return;
    }

    await this.enqueueWrite(async () => {
      const byCollection = new Map<string, JsonSyncEvent[]>();
      for (const event of events) {
        const current = byCollection.get(event.collection) || [];
        current.push(event);
        byCollection.set(event.collection, current);
      }

      for (const [collectionName, collectionEvents] of byCollection.entries()) {
        const eventIds = new Set(collectionEvents.map((event) => event.id));
        const pending = await this.readEventFile("pending", collectionName);
        const synced = await this.readEventFile("synced", collectionName);

        await this.writeEventFile(
          "pending",
          collectionName,
          pending.filter((event) => !eventIds.has(event.id))
        );
        await this.writeEventFile("synced", collectionName, [...synced, ...collectionEvents]);
      }
    });
  }

  async getSyncSummary() {
    const [pendingCollections, syncedCollections] = await Promise.all([
      this.listEventCollections("pending"),
      this.listEventCollections("synced")
    ]);
    const pending = await Promise.all(pendingCollections.map((collectionName) => this.readEventFile("pending", collectionName)));
    const synced = await Promise.all(syncedCollections.map((collectionName) => this.readEventFile("synced", collectionName)));

    return {
      dataDir: this.dataDir,
      pendingCount: pending.reduce((sum, events) => sum + events.length, 0),
      syncedCount: synced.reduce((sum, events) => sum + events.length, 0)
    };
  }

  private async enqueueWrite<T>(operation: () => Promise<T> | T): Promise<T> {
    const next = this.writeQueue.then(operation, operation);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private getTablePath(collectionName: string) {
    return path.join(this.dataDir, "tables", `${sanitizeFileName(collectionName)}.json`);
  }

  private getEventPath(kind: "pending" | "synced", collectionName: string) {
    return path.join(this.dataDir, kind, `${sanitizeFileName(collectionName)}.json`);
  }

  private async loadTable(collectionName: string): Promise<JsonTable> {
    const cached = this.tableCache.get(collectionName);
    if (cached) {
      return cached;
    }

    const serialized = await readJsonFile<Record<string, unknown>>(this.getTablePath(collectionName), {});
    const table = Object.fromEntries(
      Object.entries(serialized).map(([docId, data]) => [docId, deserializeJsonFirestoreValue(data) as JsonRecord])
    );
    this.tableCache.set(collectionName, table);
    return table;
  }

  private async writeTable(collectionName: string, table: JsonTable) {
    await writeJsonFileAtomic(this.getTablePath(collectionName), serializeJsonFirestoreValue(table));
  }

  private async applyOperations(operations: WriteOperation[], journal: boolean) {
    const changedCollections = new Set<string>();
    const journalEvents: JsonSyncEvent[] = [];

    for (const operation of operations) {
      const table = await this.loadTable(operation.ref.collectionName);
      changedCollections.add(operation.ref.collectionName);

      if (operation.type === "delete") {
        delete table[operation.ref.id];
        if (journal) {
          journalEvents.push(this.createSyncEvent(operation.ref, "delete"));
        }
        continue;
      }

      const existing = table[operation.ref.id] || null;
      if (operation.type === "update" && !existing) {
        throw new Error(`Document does not exist: ${operation.ref.path}`);
      }

      const data = replaceFirestoreData(operation.data);
      const nextDoc =
        operation.type === "set" && operation.options?.merge
          ? mergeFirestoreData(existing || {}, data)
          : operation.type === "update"
            ? mergeFirestoreData(existing || {}, data)
            : data;

      table[operation.ref.id] = nextDoc;
      if (journal) {
        journalEvents.push(this.createSyncEvent(operation.ref, "set", nextDoc));
      }
    }

    for (const collectionName of changedCollections) {
      await this.writeTable(collectionName, await this.loadTable(collectionName));
    }

    for (const event of journalEvents) {
      await this.appendEvent("pending", event);
    }
  }

  private createSyncEvent(ref: JsonDocumentReference, operation: JsonSyncOperation, data?: JsonRecord): JsonSyncEvent {
    this.sequence += 1;
    return {
      id: `${Date.now()}-${this.sequence}-${randomUUID()}`,
      collection: ref.collectionName,
      docId: ref.id,
      operation,
      data: data ? serializeJsonFirestoreValue(data) : undefined,
      createdAt: new Date().toISOString(),
      sequence: this.sequence
    };
  }

  private async appendEvent(kind: "pending" | "synced", event: JsonSyncEvent) {
    const events = await this.readEventFile(kind, event.collection);
    events.push(event);
    await this.writeEventFile(kind, event.collection, events);
  }

  private async readEventFile(kind: "pending" | "synced", collectionName: string) {
    return readJsonFile<JsonSyncEvent[]>(this.getEventPath(kind, collectionName), []);
  }

  private async writeEventFile(kind: "pending" | "synced", collectionName: string, events: JsonSyncEvent[]) {
    await writeJsonFileAtomic(this.getEventPath(kind, collectionName), events);
  }

  private async listEventCollections(kind: "pending" | "synced") {
    const dirPath = path.join(this.dataDir, kind);
    if (!existsSync(dirPath)) {
      return [];
    }

    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(dirPath);
    return entries.filter((entry) => entry.endsWith(".json")).map((entry) => entry.slice(0, -".json".length));
  }
}
