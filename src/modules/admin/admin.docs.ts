import { z } from 'zod';

import {
  errorResponses,
  paginatedResponse,
  registry,
  successResponse,
} from '../../docs/registry.js';
import { MessageSchema } from '../auth/auth.schemas.js';
import {
  AdminChallengeSchema,
  AdminChangePasswordBody,
  AdminForgotPasswordBody,
  AdminLoginBody,
  AdminLoginSchema,
  AdminMeSchema,
  AdminResendBody,
  AdminSetPasswordBody,
  AdminVerifyBody,
} from './admin-auth.schemas.js';
import {
  CountsSchema,
  NotificationSchema,
  NotificationsQuery,
  ReadNotificationsBody,
} from './notifications.schemas.js';
import { AdminSearchQuery, AdminSearchSchema } from './search.schemas.js';
import {
  CreateStaffBody,
  PasswordLinkSchema,
  StaffCreatedSchema,
  StaffIdParams,
  StaffSchema,
  UpdateStaffBody,
} from './staff.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

function route(
  method: 'get' | 'post',
  path: string,
  summary: string,
  description: string,
  body: z.ZodType | null,
  ok: { status: 200 | 204; schema?: z.ZodType; description: string },
  errors: number[],
) {
  registry.registerPath({
    method,
    path: `/api/v1${path}`,
    tags: ['Admin'],
    summary,
    description,
    ...(body ? { request: { body: json(body) } } : {}),
    responses: {
      [ok.status]: ok.schema
        ? { description: ok.description, ...json(successResponse(ok.schema)) }
        : { description: ok.description },
      ...errorResponses(...errors),
    },
  });
}

route(
  'post',
  '/admin/auth/login',
  'Admin sign-in: email and password',
  'PDF 11. Signs in: sets the HttpOnly cookies `am_admin_access` (15-minute token) and `am_admin_refresh` (sent only to ' +
    '/api/v1/admin/auth) and answers `{ signedIn: true, admin }`. With `remember` the login lasts 30 days, otherwise until ' +
    'the browser closes (12 hours at most). If the server has `ADMIN_SMS_CODE=true`, it sends a 6-digit code by SMS instead ' +
    'and answers `{ signedIn: false, challengeId, … }` for step 2; then nobody is signed in yet. Wrong email or ' +
    'password → 401 `INVALID_CREDENTIALS` (same message for both). Deactivated account → 403 `ACCOUNT_BLOCKED`. 10 failed ' +
    'tries per 15 minutes, or more than 10 codes an hour for one account → 429.',
  AdminLoginBody,
  { status: 200, schema: AdminLoginSchema, description: 'Signed in, or code sent' },
  [400, 401, 403, 429],
);

route(
  'post',
  '/admin/auth/verify',
  'Admin sign-in, step 2: the SMS code (only when it is on)',
  'Needed only after `signedIn: false`. Signs in: sets the HttpOnly cookies `am_admin_access` (15-minute token) and `am_admin_refresh` (sent only to ' +
    '/api/v1/admin/auth). With `remember` the login lasts 30 days, otherwise until the browser closes (12 hours at most). ' +
    'Wrong code → 400 `OTP_INVALID` (`details.attemptsLeft`); expired, used or 5 wrong tries → 400 `OTP_EXPIRED`.',
  AdminVerifyBody,
  { status: 200, schema: AdminMeSchema, description: 'Signed in' },
  [400, 403, 429],
);

route(
  'post',
  '/admin/auth/resend',
  'Send a new sign-in code (only when it is on)',
  'Possible from `resendAt`; sooner → 429 with `details.retryAfterSeconds`. The earlier code stops working. The ' +
    '`challengeId` stays the same. 15 minutes after the password → 400 `OTP_EXPIRED`: go back to step 1.',
  AdminResendBody,
  { status: 200, schema: AdminChallengeSchema, description: 'New code sent' },
  [400, 429],
);

route(
  'post',
  '/admin/auth/refresh',
  'Refresh the admin session',
  'Call once when an admin request returns 401, then retry it. No or ended session → 401 (cookies cleared): show the ' +
    'sign-in page.',
  null,
  { status: 200, schema: AdminMeSchema, description: 'Session refreshed' },
  [401, 429],
);

route(
  'post',
  '/admin/auth/logout',
  'Sign out of the admin',
  'Ends the session on this device and clears both cookies. Always 204. A customer login in the same browser stays.',
  null,
  { status: 204, description: 'Signed out' },
  [429],
);

route(
  'post',
  '/admin/auth/forgot-password',
  'Admin: forgot password',
  'Sends a link (30 minutes, works once) to {storefront}/admin/set-password?token=… if an active staff account uses the ' +
    'email. Always the same answer. Until an email provider is chosen the link is written to the server log.',
  AdminForgotPasswordBody,
  { status: 200, schema: MessageSchema, description: 'Request accepted' },
  [400, 429],
);

route(
  'post',
  '/admin/auth/set-password',
  'Admin: choose a password from a link',
  'For a forgotten password and for the first password of new staff. At least 10 characters. Invalid, used or expired ' +
    'link → 400 `TOKEN_INVALID`. Signs the person out everywhere; they then sign in with the new password.',
  AdminSetPasswordBody,
  { status: 200, schema: MessageSchema, description: 'Password set' },
  [400, 429],
);

route(
  'get',
  '/admin/me',
  'The signed-in staff member',
  'Name, role and `permissions`: show only the menu items whose name is in the list. The API checks every request too.',
  null,
  { status: 200, schema: AdminMeSchema, description: 'Who is signed in' },
  [401, 429],
);

route(
  'post',
  '/admin/me/password',
  'Change the own password',
  'Wrong current password → 400 `INVALID_CREDENTIALS`. This device stays signed in; all others are signed out.',
  AdminChangePasswordBody,
  { status: 200, schema: MessageSchema, description: 'Password changed' },
  [400, 401, 429],
);

route(
  'get',
  '/admin/counts',
  'Numbers for the sidebar and the bell',
  'PDF 12. Ask once a minute while the tab is visible.',
  null,
  { status: 200, schema: CountsSchema, description: 'Counts' },
  [401, 429],
);

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/notifications',
  tags: ['Admin'],
  summary: 'Notifications (the bell)',
  description:
    'Newest first, from the day the staff account was created; kept for 90 days. New orders (card orders once paid), a ' +
    'size that became low or sold out through an order, and reviews waiting for approval. The answer has data, not ' +
    'sentences: build the text in the frontend from `type`.',
  request: { query: NotificationsQuery },
  responses: {
    200: { description: 'One page', ...json(paginatedResponse(NotificationSchema)) },
    ...errorResponses(400, 401, 429),
  },
});

route(
  'post',
  '/admin/notifications/read',
  'Mark notifications as read',
  'With `ids`: those. With an empty object: all. Only for the signed-in staff member. Answers with the new counts.',
  ReadNotificationsBody,
  { status: 200, schema: CountsSchema, description: 'New counts' },
  [400, 401, 429],
);

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/search',
  tags: ['Admin'],
  summary: 'Search orders, products and customers',
  description:
    'PDF 12 search box. Finds orders by number (`AR-10482`, `#AR-10482`, `10482`), phone or name; products by Bangla or ' +
    'English name or SKU, drafts too; customers by name, phone or email. Wait about 300 ms after the last key.',
  request: { query: AdminSearchQuery },
  responses: {
    200: { description: 'Up to 5 of each', ...json(successResponse(AdminSearchSchema)) },
    ...errorResponses(400, 401, 429),
  },
});

const OWNER_ONLY = 'Owner only; a store manager gets 403. ';

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/staff',
  tags: ['Admin'],
  summary: 'Staff accounts',
  description: OWNER_ONLY + 'Everyone, deactivated accounts too. Not paginated.',
  responses: {
    200: { description: 'Staff', ...json(successResponse(z.array(StaffSchema))) },
    ...errorResponses(401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/staff',
  tags: ['Admin'],
  summary: 'Add a staff member',
  description:
    OWNER_ONLY +
    'Returns a link with which the person chooses a password (24 hours, works once). Show it with a copy button: it is not ' +
    'sent by email and cannot be read again. Email already used → 409.',
  request: { body: json(CreateStaffBody) },
  responses: {
    201: { description: 'Account created', ...json(successResponse(StaffCreatedSchema)) },
    ...errorResponses(400, 401, 403, 409, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/admin/staff/{id}',
  tags: ['Admin'],
  summary: 'Change a staff member',
  description:
    OWNER_ONLY +
    'Send only what changes: name, phone, role, isActive. Deactivating signs the person out at once. The only owner who can ' +
    'sign in cannot be deactivated or made a store manager → 409. The email cannot be changed, and accounts are never deleted.',
  request: { params: StaffIdParams, body: json(UpdateStaffBody) },
  responses: {
    200: { description: 'Changed', ...json(successResponse(StaffSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/staff/{id}/password-link',
  tags: ['Admin'],
  summary: 'New password link for a staff member',
  description:
    OWNER_ONLY +
    'For an expired invitation or a forgotten password. Earlier links stop working; the current password works until a new ' +
    'one is chosen. Deactivated account → 409.',
  request: { params: StaffIdParams },
  responses: {
    201: { description: 'Link', ...json(successResponse(PasswordLinkSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});
