import { z } from 'zod';

import {
  DeliveryHighlightsSchema,
  FooterColumnsSchema,
  SocialLinksSchema,
} from './content.schemas.js';

export const StoreInfoSchema = z
  .object({
    taglineBn: z.string().nullable().meta({ description: 'Footer text under the logo' }),
    taglineEn: z.string().nullable(),
    hotline: z.string().nullable().meta({ example: '09600-000000' }),
    whatsapp: z.string().nullable().meta({ example: '01700-000000' }),
    whatsappUrl: z.url().nullable().meta({
      description: 'Ready-made chat link built from whatsapp',
      example: 'https://wa.me/8801700000000',
    }),
    email: z.string().nullable().meta({ example: 'support@armart.example' }),
    addressBn: z.string().nullable(),
    addressEn: z.string().nullable(),
    socialLinks: SocialLinksSchema.meta({ id: 'SocialLinks' }),
    footerColumns: FooterColumnsSchema.meta({
      id: 'FooterColumns',
      description: 'Footer link columns, in order',
    }),
    deliveryHighlights: DeliveryHighlightsSchema.meta({
      id: 'DeliveryHighlights',
      description: 'Product page delivery box (PDF 03)',
    }),
    announcement: z
      .object({ textBn: z.string().nullable(), textEn: z.string().nullable() })
      .nullable()
      .meta({ description: 'Green top bar text (PDF 20); null when switched off or empty' }),
  })
  .meta({ id: 'StoreInfo' });

export type StoreInfo = z.infer<typeof StoreInfoSchema>;
