import type { Request, Response } from 'express';
import { successEnvelope } from '../../shared/envelope.js';
import {
  createCategory,
  deleteCategory,
  getCategoryById,
  listCategories,
  updateCategory,
} from './category.service.js';
import type {
  CreateCategoryInput,
  ListCategoriesQueryInput,
  UpdateCategoryInput,
} from './category.validation.js';

function paramsId(req: Request): string {
  return (req.validated?.params as { id: string }).id;
}

export async function listCategoriesHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListCategoriesQueryInput;
  const categories = await listCategories(req.user?.role ?? null, query);
  res.status(200).json(successEnvelope(categories));
}

export async function getCategoryHandler(req: Request, res: Response): Promise<void> {
  const category = await getCategoryById(paramsId(req));
  res.status(200).json(successEnvelope(category));
}

export async function createCategoryHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as CreateCategoryInput;
  const category = await createCategory(input);
  res.status(201).json(successEnvelope(category));
}

export async function updateCategoryHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as UpdateCategoryInput;
  const category = await updateCategory(paramsId(req), input);
  res.status(200).json(successEnvelope(category));
}

export async function deleteCategoryHandler(req: Request, res: Response): Promise<void> {
  await deleteCategory(paramsId(req));
  res.status(204).send();
}
