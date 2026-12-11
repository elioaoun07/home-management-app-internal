import { z } from "zod";

const optionalId = z
  .union([z.string().uuid(), z.literal("")])
  .nullish()
  .transform((value) => (value === "" ? null : value));

export const walletExpenseEdit = z.object({
  date: z.string().date().optional(),
  amount: z
    .union([z.number(), z.string().trim().min(1)])
    .transform(Number)
    .pipe(z.number().finite())
    .optional(),
  description: z.string().nullable().optional(),
  account_id: z.string().uuid().optional(),
  category_id: optionalId,
  subcategory_id: optionalId,
  trip_id: optionalId,
  lbp_change_received: z.number().finite().nullish(),
});
