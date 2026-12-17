import express, { Router } from 'express';

import { prisma } from '../../lib/prisma.js';
import { handleWebhook } from './payments.service.js';

/**
 * POST /api/v1/payments/stripe/webhook, called by Stripe's servers only. Mounted in app.ts before
 * CORS, the JSON parser and the rate limit: the signature is calculated over the exact bytes.
 */
export const webhookRouter = Router();
webhookRouter.post(
  '/api/v1/payments/stripe/webhook',
  express.raw({ type: () => true, limit: '1mb' }),
  async (req, res) => {
    await handleWebhook(prisma, req.body, req.get('stripe-signature'));
    res.json({ received: true });
  },
);
