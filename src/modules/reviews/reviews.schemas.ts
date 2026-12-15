import { z } from 'zod';

export const WriteReviewBody = z.object({
  rating: z.number().int().min(1).max(5).meta({ description: '1–5 stars', example: 5 }),
  body: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .transform((v) => (v === undefined || v === '' ? null : v))
    .meta({
      description: 'Optional text (plain text, up to 2000 characters)',
      example: 'Fresh and very hot. Will buy again.',
    }),
});
export type WriteReviewInput = z.output<typeof WriteReviewBody>;

export const REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export const WrittenReviewSchema = z
  .object({
    id: z.number().int(),
    rating: z.number().int().min(1).max(5),
    body: z.string().nullable(),
    authorName: z.string().meta({ description: 'From the profile', example: 'Rahima Akter' }),
    status: z.enum(REVIEW_STATUSES).meta({ description: 'PENDING until approved in the admin' }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'WrittenReview' });
export type WrittenReview = z.infer<typeof WrittenReviewSchema>;
