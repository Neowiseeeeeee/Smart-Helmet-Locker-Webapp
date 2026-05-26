import { z } from "zod";
import { phoneSchema, serviceSchema } from "../../domain/schemas/common.schemas.js";

export const alertSchema = z.object({
  phone: phoneSchema.optional().nullable(),
  service: serviceSchema.optional().nullable(),
  locker: z.number().int().positive().optional().nullable(),
  category: z.enum(["general", "machine", "kiosk", "inquiry"]).optional().nullable(),
  message: z.string().trim().min(1).max(280)
});
