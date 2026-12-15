import { config } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

/**
 * Sending SMS. Callers only use `sendSms`; a real provider (chosen with SMS_PROVIDER) is one new
 * class implementing SmsProvider, added to `providers` below. No caller changes.
 */
export interface SmsProvider {
  readonly name: string;
  send(to: string, text: string): Promise<void>;
}

/** Writes the message to the log instead of sending it (development and demo servers). */
export const mockSmsProvider: SmsProvider = {
  name: 'mock',
  send(to, text) {
    logger.info({ sms: { to, text } }, `[mock SMS] to ${to}: ${text}`);
    return Promise.resolve();
  },
};

const providers: Record<typeof config.sms.provider, SmsProvider> = { mock: mockSmsProvider };

/** `to` is a local number (01XXXXXXXXX). */
export async function sendSms(to: string, text: string): Promise<void> {
  const provider = providers[config.sms.provider];
  if (provider.name === 'mock' && !config.mockMessagesAllowed) {
    throw new Error('Mock SMS is not allowed in production');
  }
  await provider.send(to, text);
}
