import { z } from 'zod';

export const PaymentSchema = z
  .object({
    clientSecret: z.string().meta({
      description: 'For stripe.confirmPayment() in the browser. Do not log or store it',
      example: 'pi_123_secret_456',
    }),
    publishableKey: z
      .string()
      .meta({ description: 'For loadStripe()', example: 'pk_test_51ABCDEF' }),
    expiresAt: z.iso
      .datetime()
      .meta({ description: 'Not paid by then → the order is cancelled (30 minutes)' }),
  })
  .meta({ id: 'CardPayment', description: 'What the browser needs to pay this order by card' });
export type PaymentDto = z.infer<typeof PaymentSchema>;

export const OrderNoParams = z.object({
  orderNo: z
    .string()
    .regex(/^AR-\d{5,10}$/, 'must look like AR-10001')
    .meta({ example: 'AR-10001' }),
});
export const PayOrderBody = z.object({
  confirmationToken: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'is not valid')
    .meta({ description: 'From POST /checkout' }),
});
