import type { Request, Response } from 'express';
import { successEnvelope } from '../../shared/envelope.js';
import { listTestimonials } from './testimonials.service.js';

export async function listTestimonialsHandler(req: Request, res: Response): Promise<void> {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 3;
  const testimonials = listTestimonials(page, limit);
  const meta = {
    total: testimonials.length,
    page,
    limit,
    totalPages: 1,
  };
  res.status(200).json(successEnvelope({ testimonials, meta }));
}