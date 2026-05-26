import { z } from "zod";
import type { HelmetTypeId, PricingService, ServiceType } from "../layout.js";

export const serviceSchema = z.enum(["cleaning", "storing"]);
export const pricingServiceSchema = z.enum(["cleaning", "drying", "storing"]);
export const helmetTypeSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Helmet type must be a lowercase slug");
export const phoneSchema = z
  .string({
    required_error: "Phone number is required",
    invalid_type_error: "Phone number is required"
  })
  .trim()
  .min(7, "Phone number must be at least 7 digits")
  .max(20, "Phone number must be at most 20 digits");
export const pinSchema = z
  .string({
    required_error: "PIN is required",
    invalid_type_error: "PIN is required"
  })
  .trim()
  .regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits");
export const numericPayloadSchema = z.union([
  z.number().finite().nonnegative(),
  z.object({
    amount: z.number().finite().nonnegative().optional(),
    price: z.number().finite().nonnegative().optional(),
    minutes: z.number().int().nonnegative().optional(),
    enabled: z.union([z.number(), z.boolean()]).optional(),
    value: z.number().finite().nonnegative().optional()
  })
]);

export function parseService(value: unknown) {
  return serviceSchema.parse(value) as ServiceType;
}

export function parsePricingService(value: unknown) {
  return pricingServiceSchema.parse(value) as PricingService;
}

export function parseHelmetType(value: unknown) {
  return helmetTypeSchema.parse(value) as HelmetTypeId;
}

export function getParamString(value: string | string[] | undefined) {
  if (Array.isArray(value)) {
    return value[0] || "";
  }

  return value || "";
}

export function getNumericPayload(payload: unknown) {
  const parsed = numericPayloadSchema.parse(payload);
  if (typeof parsed === "number") {
    return parsed;
  }

  if (typeof parsed.enabled === "boolean") {
    return parsed.enabled ? 1 : 0;
  }

  return parsed.amount ?? parsed.price ?? parsed.minutes ?? parsed.value ?? parsed.enabled ?? 0;
}
