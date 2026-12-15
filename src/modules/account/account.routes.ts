import { Router } from 'express';

import { sendCreated, sendNoContent, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { customerIdOf, requireCustomer } from '../auth/auth.middleware.js';
import { toCustomerDto } from '../auth/auth.schemas.js';
import { clientMeta } from '../auth/session.service.js';
import { loadLocations } from '../locations/locations.service.js';
import {
  AddressIdParams,
  ChangePasswordBody,
  CreateAddressBody,
  UpdateAddressBody,
  UpdateProfileBody,
} from './account.schemas.js';
import {
  createAddress,
  deleteAddress,
  listAddresses,
  setDefaultAddress,
  toAddressDto,
  updateAddress,
} from './addresses.service.js';
import { activeCustomer, changePassword, updateProfile } from './profile.service.js';

/** Signed-in customer: profile (P2-BE-06) and address book (P2-BE-07). */
export const accountRouter = Router();
accountRouter.use('/me', requireCustomer);

/** GET /me — the signed-in customer (header name, account pages). */
accountRouter.get('/me', async (req, res) => {
  sendOk(res, toCustomerDto(await activeCustomer(prisma, customerIdOf(req))));
});

/** PATCH /me — name and/or email. */
accountRouter.patch('/me', async (req, res) => {
  const { body } = parseRequest(req, { body: UpdateProfileBody });
  sendOk(res, toCustomerDto(await updateProfile(prisma, customerIdOf(req), body)));
});

/** POST /me/password — set or change the password; other devices are signed out. */
accountRouter.post('/me/password', async (req, res) => {
  const { body } = parseRequest(req, { body: ChangePasswordBody });
  sendOk(
    res,
    toCustomerDto(await changePassword(prisma, res, customerIdOf(req), body, clientMeta(req))),
  );
});

/** GET /me/addresses — default first, then newest. */
accountRouter.get('/me/addresses', async (req, res) => {
  const [loc, rows] = await Promise.all([
    loadLocations(prisma),
    listAddresses(prisma, customerIdOf(req)),
  ]);
  sendOk(
    res,
    rows.map((a) => toAddressDto(loc, a)),
  );
});

/** POST /me/addresses — add one (max 10; the first becomes the default). */
accountRouter.post('/me/addresses', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateAddressBody });
  const loc = await loadLocations(prisma);
  sendCreated(res, toAddressDto(loc, await createAddress(prisma, loc, customerIdOf(req), body)));
});

/** PATCH /me/addresses/:id — change any fields (isDefault: true moves the default here). */
accountRouter.patch('/me/addresses/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: AddressIdParams, body: UpdateAddressBody });
  const loc = await loadLocations(prisma);
  sendOk(
    res,
    toAddressDto(loc, await updateAddress(prisma, loc, customerIdOf(req), params.id, body)),
  );
});

/** POST /me/addresses/:id/default — make it the default (the radio button on PDF 09). */
accountRouter.post('/me/addresses/:id/default', async (req, res) => {
  const { params } = parseRequest(req, { params: AddressIdParams });
  const loc = await loadLocations(prisma);
  sendOk(res, toAddressDto(loc, await setDefaultAddress(prisma, customerIdOf(req), params.id)));
});

/** DELETE /me/addresses/:id — 204; deleting the default moves it to the newest remaining one. */
accountRouter.delete('/me/addresses/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: AddressIdParams });
  await deleteAddress(prisma, customerIdOf(req), params.id);
  sendNoContent(res);
});
