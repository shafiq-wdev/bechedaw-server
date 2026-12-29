import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import {
  cancelBuyerOrder,
  createOrder,
  deliverBuyerOrder,
  deliverSellerOrder,
  getBuyerOrderDetail,
  getBuyerOrderReceipt,
  getSellerOrderDetail,
  listBuyerOrders,
  listSellerOrders,
  shipSellerOrder,
} from './order.service.js';
import type {
  CancelOrderBodyInput,
  CreateOrderInput,
  ListBuyerOrdersQueryInput,
  ListSellerOrdersQueryInput,
  ShipOrderBodyInput,
} from './order.validation.js';

function paramsId(req: Request): string {
  return (req.validated?.params as { id: string }).id;
}

export async function createOrderHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as CreateOrderInput;
  const order = await createOrder(getAuthContext(req), input);
  res.status(201).json(successEnvelope(order));
}

export async function listBuyerOrdersHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListBuyerOrdersQueryInput;
  const result = await listBuyerOrders(getAuthContext(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function getBuyerOrderHandler(req: Request, res: Response): Promise<void> {
  const order = await getBuyerOrderDetail(getAuthContext(req), paramsId(req));
  res.status(200).json(successEnvelope(order));
}

export async function downloadBuyerOrderReceiptHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const receipt = await getBuyerOrderReceipt(getAuthContext(req), paramsId(req));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${receipt.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(receipt.html);
}

export async function cancelBuyerOrderHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as CancelOrderBodyInput;
  const order = await cancelBuyerOrder(getAuthContext(req), paramsId(req), input);
  res.status(200).json(successEnvelope(order));
}

export async function deliverBuyerOrderHandler(req: Request, res: Response): Promise<void> {
  const order = await deliverBuyerOrder(getAuthContext(req), paramsId(req));
  res.status(200).json(successEnvelope(order));
}

export async function listSellerOrdersHandler(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListSellerOrdersQueryInput;
  const result = await listSellerOrders(getAuthContext(req), query);
  res.status(200).json(successEnvelope(result.data, result.meta));
}

export async function getSellerOrderHandler(req: Request, res: Response): Promise<void> {
  const order = await getSellerOrderDetail(getAuthContext(req), paramsId(req));
  res.status(200).json(successEnvelope(order));
}

export async function shipSellerOrderHandler(req: Request, res: Response): Promise<void> {
  const input = req.validated?.body as ShipOrderBodyInput;
  const order = await shipSellerOrder(getAuthContext(req), paramsId(req), input);
  res.status(200).json(successEnvelope(order));
}

export async function deliverSellerOrderHandler(req: Request, res: Response): Promise<void> {
  const order = await deliverSellerOrder(getAuthContext(req), paramsId(req));
  res.status(200).json(successEnvelope(order));
}
