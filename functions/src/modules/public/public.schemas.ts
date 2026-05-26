import { z } from "zod";
import { serviceSchema } from "../../domain/schemas/common.schemas.js";

export const lockerParamsSchema = z.object({
  service: serviceSchema,
  locker: z.coerce.number().int().positive()
});

export const keypadCharacterSchema = z
  .object({
    character: z.union([z.string(), z.number().int().min(0).max(9)])
  })
  .transform((payload) => ({
    character: String(payload.character)
  }))
  .refine((payload) => /^[A-Za-z0-9]$/.test(payload.character), {
    path: ["character"],
    message: "Must be a single letter or number"
  });

export const legacyKeypadInputSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9]+$/, {
  message: "Keypad payload must contain only letters and numbers"
});
