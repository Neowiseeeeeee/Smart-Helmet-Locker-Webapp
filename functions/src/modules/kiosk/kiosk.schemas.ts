import { z } from "zod";
import { helmetTypeSchema, phoneSchema, pinSchema, serviceSchema } from "../../domain/schemas/common.schemas.js";

const otpSchema = z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits");

export const checkoutSchema = z.object({
  helmetType: helmetTypeSchema.optional().nullable(),
  serviceMode: z.enum(["cleaning", "drying", "storing"]).optional().nullable()
});

export const kioskUnlockSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1)
});

export const confirmSchema = z.object({
  sessionId: z.string().min(1),
  phone: phoneSchema,
  pin: pinSchema
});

export const unlockSchema = z.object({
  sessionId: z.string().min(1).optional().nullable(),
  phone: phoneSchema.optional().nullable(),
  pin: pinSchema
});

export const closePaymentSchema = z.object({
  sessionId: z.string().min(1).optional().nullable()
});

export const recoverySchema = z.object({
  phone: phoneSchema,
  service: serviceSchema.optional().nullable(),
  locker: z.number().int().positive().optional().nullable()
});

export const recoveryVerifySchema = z.object({
  phone: phoneSchema,
  otp: otpSchema
});

export const recoveryChangePinSchema = z.object({
  phone: phoneSchema,
  otp: otpSchema,
  pin: pinSchema
});
