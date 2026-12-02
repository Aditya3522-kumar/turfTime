import { z } from "zod";

export const createTurfSchema = z.object({
  name: z.string().trim().min(1, "name is required"),
  location: z.string().trim().min(1, "location is required"),
  price_per_hour: z.number().int().positive(),
});

export const createUserSchema = z.object({
  name: z.string().trim().min(1, "name is required"),
  email: z.string().trim().toLowerCase().email("invalid email"),
});

export const createBookingSchema = z
  .object({
    turf_id: z.number().int().positive(),
    user_id: z.number().int().positive(),
    start_time: z.string().datetime({ offset: true }),
    end_time: z.string().datetime({ offset: true }),
  })
  .refine((data) => new Date(data.end_time) > new Date(data.start_time), {
    message: "end_time must be after start_time",
    path: ["end_time"],
  });