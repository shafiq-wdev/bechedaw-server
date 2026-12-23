import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import {
  createReview,
  listAdminReviews,
  listListingReviews,
  listMyReviews,
  listSellerReviews,
  removeAdminReview,
} from './review.service.js';
import type {
  CreateReviewInput,
  ListAdminReviewsQueryInput,
  ListEntityReviewsQueryInput,
  ListMyReviewsQueryInput,
} from './review.validation.js';

function paramsId(req: Request): string {
  return (req.validated?.params as { id: string }).id;
}

export async function createReviewHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as CreateReviewInput;
  const review = await createReview(getAuthContext(req), input);
  res.status(201).json(successEnvelope(review));
}

export async function listListingReviewsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListEntityReviewsQueryInput;
  const result = await listListingReviews(paramsId(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function listSellerReviewsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListEntityReviewsQueryInput;
  const result = await listSellerReviews(paramsId(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function listMyReviewsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListMyReviewsQueryInput;
  const result = await listMyReviews(getAuthContext(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function listAdminReviewsHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListAdminReviewsQueryInput;
  const result = await listAdminReviews(getAuthContext(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function removeAdminReviewHandler(req: Request, res: Response): Promise<void> {
  const review = await removeAdminReview(getAuthContext(req), paramsId(req));
  res.status(200).json(successEnvelope(review));
}
