import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import {
  banAdminUser,
  getAdminUserDetail,
  getMyProfile,
  listAdminUsers,
  promoteAdminUser,
  updateMyProfile,
  updateSellerProfile,
} from './user.service.js';
import type {
  AdminUserDetailQueryInput,
  BanUserBodyInput,
  ListAdminUsersQueryInput,
  PromoteUserBodyInput,
  UpdateMyProfileInput,
  UpdateSellerProfileInput,
} from './user.validation.js';

function paramsId(req: Request): string {
  return (req.validated?.params as { id: string }).id;
}

export async function getMe(req: Request, res: Response): Promise<void> {
  const profile = await getMyProfile(getAuthContext(req));
  res.status(200).json(successEnvelope(profile));
}

export async function patchMe(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as UpdateMyProfileInput;
  const profile = await updateMyProfile(getAuthContext(req), input);
  res.status(200).json(successEnvelope(profile));
}

export async function patchSellerProfile(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as UpdateSellerProfileInput;
  const profile = await updateSellerProfile(getAuthContext(req), input);
  res.status(200).json(successEnvelope(profile));
}

export async function listAdminUsersHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListAdminUsersQueryInput;
  const result = await listAdminUsers(query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function getAdminUserHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as AdminUserDetailQueryInput;
  const result = await getAdminUserDetail(paramsId(req), query);
  res.status(200).json(successEnvelope(result));
}

export async function banAdminUserHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as BanUserBodyInput;
  const user = await banAdminUser(paramsId(req), input);
  res.status(200).json(successEnvelope(user));
}

export async function promoteAdminUserHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as PromoteUserBodyInput;
  const user = await promoteAdminUser(paramsId(req), input);
  res.status(200).json(successEnvelope(user));
}
