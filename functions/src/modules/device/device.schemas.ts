import { z } from "zod";

export const devicePaymentSchema = z.object({
  amount: z.number().finite().positive()
});

const fuseTrippedSchema = z.union([
  z.boolean(),
  z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(["ok", "bad"]))
    .transform((value) => value === "bad")
]);

const waterLevelBinarySchema = z
  .union([
    z.number().int().min(0).max(1),
    z
      .string()
      .trim()
      .regex(/^[01]$/)
      .transform((value) => Number(value)),
    z.boolean().transform((value) => (value ? 1 : 0))
  ])
  .transform((value) => (typeof value === "number" ? value : Number(value)));

const binaryFlagSchema = z
  .union([
    z.number().int().min(0).max(1),
    z
      .string()
      .trim()
      .regex(/^[01]$/)
      .transform((value) => Number(value)),
    z.boolean().transform((value) => (value ? 1 : 0))
  ])
  .transform((value) => (typeof value === "number" ? value : Number(value)));

export const deviceTelemetrySchema = z
  .object({
    slot: z.number().int().positive().optional(),
    service: z.enum(["cleaning", "storing"]).optional(),
    locker: z.number().int().positive().optional(),
    temperature: z.number().finite().optional(),
    humidity: z.number().finite().optional(),
    gas: z.number().finite().optional(),
    voc: z.number().finite().optional(),
    VOC: z.number().finite().optional(),
    uv: z.number().finite().optional(),
    fuseTripped: fuseTrippedSchema.optional(),
    wifiConnected: z.boolean().optional(),
    waterLevel: waterLevelBinarySchema.optional()
  })
  .transform((value) => ({
    ...value,
    voc:
      typeof value.voc === "number"
        ? value.voc
        : typeof value.VOC === "number"
          ? value.VOC
          : typeof value.gas === "number"
            ? value.gas
            : undefined
  }));

export const deviceDoneSchema = z.object({
  slot: z.number().int().positive()
});

export const deviceRetrievedSchema = z.object({
  slot: z.number().int().positive()
});

export const deviceDoorCloseSchema = z.object({
  locker: z.number().int().min(1).max(6),
  hasLoad: binaryFlagSchema,
  isClosed: binaryFlagSchema
});
