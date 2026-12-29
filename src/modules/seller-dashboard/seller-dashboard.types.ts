import type { SellerOrderSummaryDto } from '../orders/order.types.js';

export interface SellerDashboardListingsDto {
  active: number;
  pending: number;
  sold: number;
  other?: number;
}

export interface SellerDashboardMonthlySalesDto {
  month: string;
  revenue: number;
  orders: number;
}

export interface SellerDashboardOverviewDto {
  listings: SellerDashboardListingsDto;
  ordersReceived: number;
  salesRevenue: number;
  pendingShipments: number;
  recentOrders: SellerOrderSummaryDto[];
  monthlySales: SellerDashboardMonthlySalesDto[];
}
