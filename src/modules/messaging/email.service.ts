import { config } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

/**
 * Sending email. No provider is chosen yet (plan.md open question 7): messages are written to the
 * log where mock messages are allowed, and dropped with a warning elsewhere.
 */
export function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (config.mockMessagesAllowed) {
    logger.info({ email: { to, subject, text } }, `[mock email] to ${to}: ${subject}`);
  } else {
    logger.warn({ to, subject }, 'No email provider configured; email not sent');
  }
  return Promise.resolve();
}
