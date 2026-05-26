import { z } from "zod";
import { serviceSchema } from "../../domain/schemas/common.schemas.js";

export const devLockerParamsSchema = z.object({
  service: serviceSchema,
  locker: z.coerce.number().int().positive()
});

export const devSkipIntervalSchema = z.object({
  n: z.coerce.number().int().positive().max(600).optional(),
  minutes: z.coerce.number().int().positive().max(600).optional(),
  intervals: z.coerce.number().int().positive().max(600).optional()
}).transform((payload) => ({
  minutes: payload.n ?? payload.minutes ?? payload.intervals ?? 1
}));

export const devCoinMqttSchema = z
  .object({
    amount: z.coerce.number().finite().positive(),
    service: serviceSchema.optional(),
    locker: z.coerce.number().int().positive().optional(),
    publishMqtt: z.coerce.boolean().optional(),
    topic: z.string().trim().min(1).max(256).optional()
  })
  .superRefine((payload, context) => {
    const hasService = typeof payload.service === "string";
    const hasLocker = typeof payload.locker === "number";
    if (hasService !== hasLocker) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide both service and locker together"
      });
    }
  });

export const devClearAllDataSchema = z.object({
  confirm: z.literal("CLEAR_ALL_DATA")
});
