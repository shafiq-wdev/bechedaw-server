import type { OrderDetailDto } from './order.types.js';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function formatReceiptDate(value: string | null | undefined): string {
  if (!value) {
    return 'Not available';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Not available';
  }
  const formatted = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date);
  return `${formatted} UTC`;
}

function formatMoney(amount: number, currency: string): string {
  const safeCurrency = currency || 'BDT';
  try {
    const formatted = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
    return `${safeCurrency} ${formatted}`;
  } catch {
    return `${safeCurrency} ${amount}`;
  }
}

function titleCase(value: string): string {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function detailRow(label: string, value: string): string {
  return `<tr><th scope="row">${escapeHtml(label)}</th><td>${value}</td></tr>`;
}

function addressLines(order: OrderDetailDto): string {
  const address = order.shippingAddress;
  const locality = [address.area, address.city].filter(Boolean).join(', ');
  const lines = [
    address.fullName,
    address.phone,
    address.line1,
    [locality, address.postalCode].filter(Boolean).join(' '),
    address.notes ? `Notes: ${address.notes}` : '',
  ].filter((line) => line.length > 0);
  return lines.map((line) => escapeHtml(line)).join('<br />');
}

/** Build a self-contained, printable HTML receipt for a paid order. */
export function renderOrderReceiptHtml(order: OrderDetailDto): string {
  const reference = `#${order.id.slice(-8).toUpperCase()}`;
  const currency = order.currency || 'BDT';
  const sellerName = order.seller.businessName ?? 'Bechedaw seller';
  const listingTitle = order.listingSnapshot?.title ?? order.listing.title;
  const condition = order.listingSnapshot
    ? titleCase(order.listingSnapshot.condition)
    : 'Not available';
  const method = order.payment?.method ? titleCase(order.payment.method) : 'Not available';
  const transactionId = order.payment?.transactionId ?? 'Not available';
  const paidAt = order.payment?.paidAt ?? order.timeline.confirmedAt ?? order.timeline.createdAt;
  const total = formatMoney(order.amount, currency);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bechedaw receipt ${escapeHtml(reference)}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 16px;
      background: #f5f7f6;
      color: #1f2933;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      line-height: 1.5;
    }
    .receipt {
      max-width: 760px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #d9e2dd;
      border-radius: 16px;
      padding: 36px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
    }
    .header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 16px;
      border-bottom: 2px solid #0f766e;
      padding-bottom: 20px;
      margin-bottom: 24px;
    }
    .brand { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; color: #0f766e; }
    .subtitle { margin: 4px 0 0; color: #52606d; font-size: 14px; }
    .reference { text-align: right; }
    .reference strong { display: block; font-size: 20px; }
    .reference span { color: #52606d; font-size: 13px; }
    .badge {
      display: inline-block;
      margin-top: 8px;
      padding: 4px 10px;
      border-radius: 999px;
      background: #dcfce7;
      color: #166534;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    h2 {
      margin: 24px 0 8px;
      font-size: 14px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #52606d;
    }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 9px 0; text-align: left; vertical-align: top; border-bottom: 1px solid #eef2f0; }
    th { width: 42%; color: #52606d; font-weight: 500; }
    td { font-weight: 500; }
    .line-items td, .line-items th { border-bottom: 1px solid #d9e2dd; }
    .line-items th { width: auto; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; }
    .line-items .number { text-align: right; white-space: nowrap; }
    .total {
      margin-top: 20px;
      padding: 16px 18px;
      border-radius: 12px;
      background: #f0fdfa;
      border: 1px solid #99f6e4;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      font-size: 18px;
      font-weight: 700;
    }
    .total span:last-child { color: #0f766e; font-size: 22px; }
    .footer {
      margin-top: 28px;
      padding-top: 18px;
      border-top: 1px solid #d9e2dd;
      color: #7b8794;
      font-size: 12px;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .receipt { border: 0; border-radius: 0; box-shadow: none; max-width: none; padding: 0; }
    }
  </style>
</head>
<body>
  <main class="receipt">
    <header class="header">
      <div>
        <div class="brand">Bechedaw</div>
        <p class="subtitle">Marketplace payment receipt</p>
      </div>
      <div class="reference">
        <strong>${escapeHtml(reference)}</strong>
        <span>Order ID: ${escapeHtml(order.id)}</span>
        <div class="badge">Paid</div>
      </div>
    </header>

    <section aria-label="Order summary">
      <h2>Order summary</h2>
      <table>
        <tbody>
          ${detailRow('Order date', escapeHtml(formatReceiptDate(order.timeline.createdAt)))}
          ${detailRow('Paid on', escapeHtml(formatReceiptDate(paidAt)))}
          ${detailRow('Payment status', escapeHtml(titleCase(order.paymentStatus)))}
          ${detailRow('Order status', escapeHtml(titleCase(order.status)))}
          ${detailRow('Seller', escapeHtml(sellerName))}
          ${detailRow('Buyer', escapeHtml(order.buyer.name))}
        </tbody>
      </table>
    </section>

    <section aria-label="Item">
      <h2>Item</h2>
      <table class="line-items">
        <thead>
          <tr><th scope="col">Item</th><th scope="col">Condition</th><th scope="col">Qty</th><th scope="col" class="number">Amount</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>${escapeHtml(listingTitle)}</td>
            <td>${escapeHtml(condition)}</td>
            <td>1</td>
            <td class="number">${escapeHtml(formatMoney(order.amount, currency))}</td>
          </tr>
        </tbody>
      </table>
      <div class="total"><span>Total paid</span><span>${escapeHtml(total)}</span></div>
    </section>

    <section aria-label="Payment details">
      <h2>Payment details</h2>
      <table>
        <tbody>
          ${detailRow('Payment method', escapeHtml(method))}
          ${detailRow('Transaction ID', escapeHtml(transactionId))}
          ${detailRow('Amount', escapeHtml(formatMoney(order.payment?.amount ?? order.amount, order.payment?.currency ?? currency)))}
        </tbody>
      </table>
    </section>

    <section aria-label="Shipping address">
      <h2>Shipping address</h2>
      <table>
        <tbody>
          ${detailRow('Deliver to', addressLines(order))}
        </tbody>
      </table>
    </section>

    <footer class="footer">
      This receipt confirms payment for order ${escapeHtml(reference)} on Bechedaw. Keep it for your records.
    </footer>
  </main>
</body>
</html>`;
}
