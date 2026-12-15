import { z } from 'zod';

import { PhoneSchema } from '../../lib/phone.js';
import { Email, Name, NewPassword } from '../auth/auth.schemas.js';
import { PlaceSchema, ThanaSchema } from '../locations/locations.schemas.js';

export const UpdateProfileBody = z
  .object({
    name: Name.optional(),
    email: Email.nullable()
      .optional()
      .meta({ description: 'null removes it (only if the account has a phone)' }),
  })
  .refine((b) => b.name !== undefined || b.email !== undefined, {
    error: 'Send name and/or email',
  });

export const ChangePasswordBody = z.object({
  currentPassword: z
    .string()
    .max(128)
    .optional()
    .meta({ description: 'Required when the account already has a password' }),
  newPassword: NewPassword,
});

export const ADDRESS_LABELS = ['HOME', 'OFFICE', 'OTHER'] as const;
const id = z.number().int().min(1);

const addressFields = {
  label: z
    .enum(ADDRESS_LABELS)
    .meta({ description: 'PDF 09: Home (বাসা), Office (অফিস) or Other' }),
  recipientName: Name.meta({ example: 'Rahima Akter' }),
  phone: PhoneSchema,
  divisionId: id.meta({ example: 6 }),
  districtId: id.meta({ example: 47 }),
  thanaId: id.meta({ example: 1003 }),
  addressLine: z
    .string()
    .trim()
    .min(5, 'Enter the house, road and area')
    .max(255)
    .meta({ description: 'House, road, area', example: 'House 12, Road 5' }),
};

export const CreateAddressBody = z.object({
  ...addressFields,
  label: addressFields.label.default('HOME'),
  isDefault: z
    .boolean()
    .optional()
    .meta({ description: 'Make it the default (the first address always is)' }),
});
export type CreateAddressInput = z.output<typeof CreateAddressBody>;

export const UpdateAddressBody = z
  .object({
    label: addressFields.label.optional(),
    recipientName: addressFields.recipientName.optional(),
    phone: addressFields.phone.optional(),
    divisionId: addressFields.divisionId.optional(),
    districtId: addressFields.districtId.optional(),
    thanaId: addressFields.thanaId.optional(),
    addressLine: addressFields.addressLine.optional(),
    isDefault: z.literal(true).optional().meta({
      description: 'Only true: there is always one default; choose another address to move it',
    }),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    error: 'Send at least one field',
  });
export type UpdateAddressInput = z.output<typeof UpdateAddressBody>;

export const AddressIdParams = z.object({
  id: z.coerce.number().int().min(1).meta({ example: 1 }),
});

export const AddressSchema = z
  .object({
    id: z.number().int(),
    label: z.enum(ADDRESS_LABELS),
    recipientName: z.string(),
    phone: z.string().meta({ example: '01712345678' }),
    division: PlaceSchema,
    district: PlaceSchema,
    thana: ThanaSchema,
    addressLine: z.string().meta({ example: 'House 12, Road 5' }),
    isDefault: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({
    id: 'Address',
    description:
      'Saved address (PDF 09). Card text: addressLine, thana, district (e.g. "House 12, Road 5, Dhanmondi, Dhaka")',
  });
export type AddressDto = z.infer<typeof AddressSchema>;
