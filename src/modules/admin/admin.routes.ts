import { Router } from 'express';
import { adminOverviewRouter } from './admin.overview.routes.js';

const router = Router();

router.use('/admin', adminOverviewRouter);

export default router;