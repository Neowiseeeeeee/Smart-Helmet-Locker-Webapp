import { z } from "zod";

function firstQueryValue(value: unknown) {
  return Array.isArray(value) ? value[0] : value;
}

function parseOptionalInteger(value: unknown) {
  const candidate = firstQueryValue(value);
  if (candidate === undefined || candidate === null || candidate === "") {
    return undefined;
  }

  const parsed = Number(candidate);
  if (!Number.isFinite(parsed)) {
    return Number.NaN;
  }

  return Math.trunc(parsed);
}

function parseOptionalString(value: unknown) {
  const candidate = firstQueryValue(value);
  if (candidate === undefined || candidate === null) {
    return undefined;
  }

  const normalized = String(candidate).trim();
  return normalized || undefined;
}

export const adminLoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128)
});

export const adminPasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(4).max(128)
});

export const helmetTypeCreateSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  name: z.string().trim().min(1).max(64),
  dryingMinutes: z.number().finite().positive(),
  dryingStage1Minutes: z.number().finite().positive().optional(),
  dryingStage2Minutes: z.number().finite().positive().optional(),
  dryingStage3Minutes: z.number().finite().positive().optional(),
  cleaningMinutes: z.number().finite().positive(),
  cleaningPrice: z.number().finite().nonnegative(),
  enabled: z.boolean().optional()
});

export const helmetTypeConfigSchema = z
  .object({
    name: z.string().trim().min(1).max(64).optional(),
    dryingMinutes: z.number().finite().positive().optional(),
    dryingStage1Minutes: z.number().finite().positive().optional(),
    dryingStage2Minutes: z.number().finite().positive().optional(),
    dryingStage3Minutes: z.number().finite().positive().optional(),
    cleaningMinutes: z.number().finite().positive().optional(),
    cleaningPrice: z.number().finite().nonnegative().optional(),
    enabled: z.boolean().optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one helmet setting must be provided"
  });

export const storingDurationSchema = z.union([
  z.number().finite().positive(),
  z.object({
    minutes: z.number().finite().positive()
  })
]);

export const feedbackFormSettingsSchema = z.object({
  enabled: z.boolean(),
  feedbackFormUrl: z.preprocess(
    (value) => {
      if (value === null) {
        return null;
      }

      const normalized = parseOptionalString(value);
      return normalized === undefined ? undefined : normalized;
    },
    z.union([z.string().max(2048), z.null()]).optional()
  ),
  qrImageUrl: z.preprocess(
    (value) => {
      if (value === null) {
        return null;
      }

      const normalized = parseOptionalString(value);
      return normalized === undefined ? undefined : normalized;
    },
    z.union([z.string().max(2048), z.null()]).optional()
  )
});

export const overdueChargeCapSchema = z.union([
  z.number().finite().nonnegative(),
  z.object({
    amount: z.number().finite().nonnegative()
  }),
  z.object({
    overdueChargeCapPhp: z.number().finite().nonnegative()
  })
]);

export const overdueChargePerCycleSchema = z.union([
  z.number().finite().nonnegative(),
  z.object({
    amount: z.number().finite().nonnegative()
  }),
  z.object({
    overdueChargePerCyclePhp: z.number().finite().nonnegative()
  })
]);

export const retrievalGracePeriodSchema = z.union([
  z.number().finite().nonnegative(),
  z.object({
    seconds: z.number().finite().nonnegative()
  }),
  z.object({
    minutes: z.number().finite().nonnegative()
  }),
  z.object({
    retrievalGraceSeconds: z.number().finite().nonnegative()
  })
]);

export const transactionLogRetentionSchema = z.union([
  z.number().finite().nonnegative(),
  z.object({
    days: z.number().finite().nonnegative()
  }),
  z.object({
    transactionLogRetentionDays: z.number().finite().nonnegative()
  })
]);

export const accountProfileUpdateSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[a-z0-9._-]+$/)
      .optional(),
    contactName: z.string().trim().min(1).max(64).optional(),
    contactPhone: z.string().trim().min(7).max(32).optional()
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one profile field must be provided"
  });

const dateFilterSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const adminTransactionLogsQuerySchema = z
  .object({
    page: z
      .preprocess(parseOptionalInteger, z.number().int().min(1).max(100000).optional())
      .default(1),
    pageSize: z
      .preprocess(parseOptionalInteger, z.number().int().min(5).max(100).optional())
      .default(20),
    mode: z
      .preprocess(
        (value) => {
          const normalized = parseOptionalString(value);
          return normalized ? normalized.toLowerCase() : undefined;
        },
        z.enum(["all", "storing", "cleaning", "drying"]).optional()
      )
      .default("all"),
    phone: z.preprocess(parseOptionalString, z.string().max(32).optional()).default(""),
    lockerId: z.preprocess(parseOptionalInteger, z.number().int().positive().optional()),
    from: z.preprocess(parseOptionalString, dateFilterSchema.optional()),
    to: z.preprocess(parseOptionalString, dateFilterSchema.optional())
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "From date must be before or equal to to date"
  });

export const adminTransactionLogsExportQuerySchema = z
  .object({
    mode: z
      .preprocess(
        (value) => {
          const normalized = parseOptionalString(value);
          return normalized ? normalized.toLowerCase() : undefined;
        },
        z.enum(["all", "storing", "cleaning", "drying"]).optional()
      )
      .default("all"),
    phone: z.preprocess(parseOptionalString, z.string().max(32).optional()).default(""),
    lockerId: z.preprocess(parseOptionalInteger, z.number().int().positive().optional()),
    from: z.preprocess(parseOptionalString, dateFilterSchema.optional()),
    to: z.preprocess(parseOptionalString, dateFilterSchema.optional())
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "From date must be before or equal to to date"
  });
