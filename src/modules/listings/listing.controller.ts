import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import {
  approveAdminListing,
  createListing,
  deleteAdminListing,
  deleteSellerListing,
  featureAdminListing,
  getAdminListing,
  getListingDetail,
  getSellerListing,
  listAdminListings,
  listFeaturedListings,
  listPublicListings,
  listSellerListings,
  rejectAdminListing,
  updateSellerListing,
} from './listing.service.js';
import type {
  CreateListingInput,
  DeleteListingBodyInput,
  FeatureListingBodyInput,
  ListAdminListingsQueryInput,
  ListFeaturedListingsQueryInput,
  ListPublicListingsQueryInput,
  ListSellerListingsQueryInput,
  RejectListingBodyInput,
  UpdateListingInput,
} from './listing.validation.js';

function paramsId(req: Request): string {
  return (req.validated?.params as { id: string }).id;
}

export async function listPublicListingsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListPublicListingsQueryInput;
  const result = await listPublicListings(query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function listFeaturedListingsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListFeaturedListingsQueryInput;
  const listings = await listFeaturedListings(query);
  res.status(200).json(successEnvelope(listings));
}

export async function getListingHandler(req: Request, res: Response): Promise<void> {
  const listing = await getListingDetail(paramsId(req), req.user ?? null);
  res.status(200).json(successEnvelope(listing));
}

export async function listSellerListingsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListSellerListingsQueryInput;
  const result = await listSellerListings(getAuthContext(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function createListingHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as CreateListingInput;
  const listing = await createListing(getAuthContext(req), input);
  res.status(201).json(successEnvelope(listing));
}

export async function getSellerListingHandler(req: Request, res: Response): Promise<void> {
  const listing = await getSellerListing(getAuthContext(req), paramsId(req));
  res.status(200).json(successEnvelope(listing));
}

export async function updateSellerListingHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as UpdateListingInput;
  const listing = await updateSellerListing(getAuthContext(req), paramsId(req), input);
  res.status(200).json(successEnvelope(listing));
}

export async function deleteSellerListingHandler(req: Request, res: Response): Promise<void> {
  await deleteSellerListing(getAuthContext(req), paramsId(req));
  res.status(204).send();
}

export async function listAdminListingsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListAdminListingsQueryInput;
  const result = await listAdminListings(query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function getAdminListingHandler(req: Request, res: Response): Promise<void> {
  const listing = await getAdminListing(paramsId(req));
  res.status(200).json(successEnvelope(listing));
}

export async function approveAdminListingHandler(req: Request, res: Response): Promise<void> {
  const auth = getAuthContext(req);
  const listing = await approveAdminListing(paramsId(req), auth.userId);
  res.status(200).json(successEnvelope(listing));
}

export async function rejectAdminListingHandler(req: Request, res: Response): Promise<void> {
  const auth = getAuthContext(req);
  const input = req.validated?.body as RejectListingBodyInput;
  const listing = await rejectAdminListing(paramsId(req), auth.userId, input);
  res.status(200).json(successEnvelope(listing));
}

export async function featureAdminListingHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as FeatureListingBodyInput;
  const listing = await featureAdminListing(paramsId(req), input);
  res.status(200).json(successEnvelope(listing));
}

export async function deleteAdminListingHandler(req: Request, res: Response): Promise<void> {
  const auth = getAuthContext(req);
  const input = req.validated?.body as DeleteListingBodyInput;
  await deleteAdminListing(paramsId(req), auth.userId, input);
  res.status(204).send();
}
