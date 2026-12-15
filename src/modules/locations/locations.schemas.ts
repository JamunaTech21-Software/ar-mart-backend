import { z } from 'zod';

const id = z.coerce.number().int().min(1).max(100_000);

export const PlaceSchema = z
  .object({
    id: z.number().int().meta({ example: 6 }),
    nameBn: z.string().meta({ example: 'ঢাকা' }),
    nameEn: z.string().meta({ example: 'Dhaka' }),
  })
  .meta({ id: 'Place', description: 'A division, district or thana' });

export const ThanaSchema = PlaceSchema.extend({
  isCityArea: z
    .boolean()
    .meta({ description: 'Metropolitan thana (e.g. Dhanmondi) rather than an upazila' }),
}).meta({ id: 'Thana' });

export const DistrictsQuerySchema = z.object({
  division: id
    .optional()
    .meta({ description: 'Division id; omit for all 64 districts', example: 6 }),
});
export const ThanasQuerySchema = z.object({
  district: id.meta({ description: 'District id', example: 47 }),
});
