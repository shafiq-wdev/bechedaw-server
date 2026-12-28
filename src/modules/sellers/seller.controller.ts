import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import {
  approveAdminSeller,
  approveSellerApplication,
  banAdminSeller,
  getAdminSellerApplication,
  getAdminSellerDetail,
  getMySellerApplication,
  listAdminSellerApplications,
  listAdminSellers,
  rejectSellerApplication,
  submitSellerApplication,
} from './seller.service.js';
import type {
  AdminSellerDetailQueryInput,
  BanSellerBodyInput,
  ListAdminApplicationsQueryInput,
  ListAdminSellersQueryInput,
  RejectApplicationBodyInput,
  SubmitSellerApplicationInput,
} from './seller.validation.js';

function paramsId(req: Request): string {
  return (req.validated?.params as { id: string }).id;
}

export async function submitSellerApplicationHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as SubmitSellerApplicationInput;
  const application = await submitSellerApplication(getAuthContext(req), input);
  res.status(201).json(successEnvelope(application));
}

export async function getMySellerApplicationHandler(req: Request, res: Response): Promise<void> {
  const application = await getMySellerApplication(getAuthContext(req));
  res.status(200).json(successEnvelope(application));
}

export async function listAdminSellerApplicationsHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const query = req.validated?.query as ListAdminApplicationsQueryInput;
  const result = await listAdminSellerApplications(query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function getAdminSellerApplicationHandler(req: Request, res: Response): Promise<void> {
  const application = await getAdminSellerApplication(paramsId(req));
  res.status(200).json(successEnvelope(application));
}

export async function approveSellerApplicationHandler(req: Request, res: Response): Promise<void> {
  const auth = getAuthContext(req);
  const application = await approveSellerApplication(paramsId(req), auth.userId);
  res.status(200).json(successEnvelope(application));
}

export async function rejectSellerApplicationHandler(req: Request, res: Response): Promise<void> {
  const auth = getAuthContext(req);
  const input = req.validated?.body as RejectApplicationBodyInput;
  const application = await rejectSellerApplication(paramsId(req), auth.userId, input);
  res.status(200).json(successEnvelope(application));
}

export async function listAdminSellersHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListAdminSellersQueryInput;
  const result = await listAdminSellers(query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function getAdminSellerHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as AdminSellerDetailQueryInput;
  const result = await getAdminSellerDetail(paramsId(req), query);
  res.status(200).json(successEnvelope(result));
}

export async function approveAdminSellerHandler(req: Request, res: Response): Promise<void> {
  const seller = await approveAdminSeller(paramsId(req));
  res.status(200).json(successEnvelope(seller));
}

export async function banAdminSellerHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as BanSellerBodyInput;
  const seller = await banAdminSeller(paramsId(req), input);
  res.status(200).json(successEnvelope(seller));
}
