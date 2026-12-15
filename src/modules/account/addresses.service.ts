import type { Address, PrismaClient } from '../../generated/prisma/client.js';
import { conflict, type FieldIssue, notFound, validationError } from '../../lib/http/errors.js';
import type { Locations } from '../locations/locations.service.js';
import type { AddressDto, CreateAddressInput, UpdateAddressInput } from './account.schemas.js';

export const MAX_ADDRESSES = 10;
type Db = Pick<PrismaClient, 'address' | '$transaction'>;
const ORDER = [
  { isDefault: 'desc' as const },
  { createdAt: 'desc' as const },
  { id: 'desc' as const },
];

/** The thana must be in the district, and the district in the division. */
export function checkPlace(
  loc: Locations,
  p: { divisionId: number; districtId: number; thanaId: number },
): void {
  const issues: FieldIssue[] = [];
  const issue = (path: string, message: string) => issues.push({ location: 'body', path, message });
  const district = loc.district.get(p.districtId);
  const thana = loc.thana.get(p.thanaId);
  if (!loc.division.has(p.divisionId)) issue('divisionId', 'Choose a division');
  if (!district) issue('districtId', 'Choose a district');
  else if (district.divisionId !== p.divisionId)
    issue('districtId', 'This district is not in the chosen division');
  if (!thana) issue('thanaId', 'Choose a thana');
  else if (thana.districtId !== p.districtId)
    issue('thanaId', 'This thana is not in the chosen district');
  if (issues.length) throw validationError(issues);
}

export function toAddressDto(loc: Locations, a: Address): AddressDto {
  const division = loc.division.get(a.divisionId);
  const district = loc.district.get(a.districtId);
  const thana = loc.thana.get(a.thanaId);
  if (!division || !district || !thana)
    throw new Error(`Address ${String(a.id)} points to a missing location`);
  return {
    id: a.id,
    label: a.label,
    recipientName: a.recipientName,
    phone: a.phone,
    division: { id: division.id, nameBn: division.nameBn, nameEn: division.nameEn },
    district: { id: district.id, nameBn: district.nameBn, nameEn: district.nameEn },
    thana: {
      id: thana.id,
      nameBn: thana.nameBn,
      nameEn: thana.nameEn,
      isCityArea: thana.isCityArea,
    },
    addressLine: a.addressLine,
    isDefault: a.isDefault,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

/** Default first, then newest. */
export const listAddresses = (db: Pick<PrismaClient, 'address'>, customerId: number) =>
  db.address.findMany({ where: { customerId }, orderBy: ORDER });

async function own(
  db: Pick<PrismaClient, 'address'>,
  customerId: number,
  id: number,
): Promise<Address> {
  const address = await db.address.findFirst({ where: { id, customerId } });
  if (!address) throw notFound('Address not found');
  return address;
}

export async function createAddress(
  db: Db,
  loc: Locations,
  customerId: number,
  input: CreateAddressInput,
): Promise<Address> {
  checkPlace(loc, input);
  const { isDefault, ...data } = input;
  return db.$transaction(async (tx) => {
    const count = await tx.address.count({ where: { customerId } });
    if (count >= MAX_ADDRESSES)
      throw conflict(`You can save up to ${String(MAX_ADDRESSES)} addresses. Delete one first`);
    const makeDefault = count === 0 || isDefault === true;
    if (makeDefault)
      await tx.address.updateMany({
        where: { customerId, isDefault: true },
        data: { isDefault: false },
      });
    return tx.address.create({ data: { ...data, customerId, isDefault: makeDefault } });
  });
}

export async function updateAddress(
  db: Db,
  loc: Locations,
  customerId: number,
  id: number,
  input: UpdateAddressInput,
): Promise<Address> {
  const current = await own(db, customerId, id);
  const { isDefault, ...changes } = input;
  const fields = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  checkPlace(loc, {
    divisionId: input.divisionId ?? current.divisionId,
    districtId: input.districtId ?? current.districtId,
    thanaId: input.thanaId ?? current.thanaId,
  });
  return db.$transaction(async (tx) => {
    if (isDefault && !current.isDefault) {
      await tx.address.updateMany({
        where: { customerId, isDefault: true },
        data: { isDefault: false },
      });
    }
    return tx.address.update({
      where: { id },
      data: { ...fields, ...(isDefault ? { isDefault: true } : {}) },
    });
  });
}

export async function setDefaultAddress(db: Db, customerId: number, id: number): Promise<Address> {
  await own(db, customerId, id);
  return db.$transaction(async (tx) => {
    await tx.address.updateMany({
      where: { customerId, isDefault: true },
      data: { isDefault: false },
    });
    return tx.address.update({ where: { id }, data: { isDefault: true } });
  });
}

/** Deleting the default makes the newest remaining address the default. */
export async function deleteAddress(db: Db, customerId: number, id: number): Promise<void> {
  const address = await own(db, customerId, id);
  await db.$transaction(async (tx) => {
    await tx.address.delete({ where: { id } });
    if (!address.isDefault) return;
    const next = await tx.address.findFirst({ where: { customerId }, orderBy: ORDER });
    if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
  });
}
