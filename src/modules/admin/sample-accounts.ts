import { config } from '../../config/env.js';

/** Staff accounts of the sample data. Their password is public (README), so development only. */
export const SAMPLE_STAFF_PASSWORD = 'armart-demo-123';
export const SAMPLE_STAFF = [
  { name: 'Sample Owner', email: 'owner@example.com', phone: '01700000001', role: 'OWNER' },
  {
    name: 'Sample Manager',
    email: 'manager@example.com',
    phone: '01700000002',
    role: 'STORE_MANAGER',
  },
] as const;

/**
 * The seed never creates them in production. This also covers a demo server whose database is later
 * used with NODE_ENV=production: there the sample accounts cannot sign in or get a password link.
 */
export const isDisabledSample = (email: string): boolean =>
  config.isProduction && SAMPLE_STAFF.some((s) => s.email === email);
