import { getPool, setCors } from './_lib/db.js';
import { finalizeOrderPayment } from './functions/[name].js';

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const paymentId = body?.data?.id || req.query?.['data.id'] || req.query?.id;

    if (!paymentId) {
      return res.status(200).json({ received: true });
    }

    const mpToken = process.env.MERCADO_PAGO_ACCESS_TOKEN;
    if (!mpToken) {
      return res.status(200).json({ received: true, warning: 'MERCADO_PAGO_ACCESS_TOKEN missing' });
    }

    const mpResp = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${mpToken}` },
    });

    if (!mpResp.ok) {
      return res.status(200).json({ received: true });
    }

    const mpData: any = await mpResp.json();
    const pool = getPool();

    const oRes = await pool.query(
      'SELECT * FROM public.orders WHERE mp_payment_id = $1 OR id::text = $2 LIMIT 1',
      [String(paymentId), String(mpData.external_reference || '')]
    );
    const order = oRes.rows[0];

    if (order && mpData.status === 'approved') {
      await finalizeOrderPayment(pool, order);
    } else if (order && (mpData.status === 'rejected' || mpData.status === 'cancelled')) {
      await pool.query("UPDATE public.orders SET payment_status = 'failed', updated_at = now() WHERE id = $1", [order.id]);
    }

    return res.status(200).json({ received: true });
  } catch (err: any) {
    console.error('[api/webhook-mercadopago] Error:', err);
    return res.status(200).json({ received: true, error: err?.message });
  }
}
