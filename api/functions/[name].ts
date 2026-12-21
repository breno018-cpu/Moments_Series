import crypto from 'crypto';
import { getPool, verifyAdminToken, setCors } from '../_lib/db.js';

async function resolveAccessLink(pool: any, seriesId: string): Promise<{ link: string; title: string }> {
  let title = 'Conteúdo Moments Séries';
  let link = '';

  const sInfo = await pool.query('SELECT title FROM public.series WHERE id = $1 LIMIT 1', [seriesId]);
  if (sInfo.rows[0]?.title) {
    title = sInfo.rows[0].title;
  } else {
    const aInfo = await pool.query('SELECT title FROM public.animes WHERE id = $1 LIMIT 1', [seriesId]);
    if (aInfo.rows[0]?.title) title = aInfo.rows[0].title;
  }

  const sLink = await pool.query('SELECT access_link FROM public.series_access_links WHERE series_id = $1 LIMIT 1', [seriesId]);
  if (sLink.rows[0]?.access_link) {
    link = sLink.rows[0].access_link;
  } else {
    const aLink = await pool.query('SELECT access_link FROM public.anime_access_links WHERE anime_id = $1 LIMIT 1', [seriesId]);
    if (aLink.rows[0]?.access_link) link = aLink.rows[0].access_link;
  }

  return { link: link || 'Link não disponível', title };
}

async function sendAccessEmail(to: string, customerName: string, title: string, accessLink: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !to) return { sent: false, id: null };

  const from = process.env.EMAIL_FROM || 'Moments Séries <acesso@momentsseries.com.br>';
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#0b0d14;color:#fff;padding:28px;border-radius:14px;">
      <h2 style="color:#E31C25;margin-top:0;">Moments Séries — Acesso Liberado!</h2>
      <p>Olá, <strong>${customerName || 'Cliente'}</strong>!</p>
      <p>Seu pagamento para <strong>${title}</strong> foi confirmado com sucesso.</p>
      <div style="margin:24px 0;padding:18px;background:#161926;border-radius:10px;border:1px solid #2a2f45;">
        <p style="margin:0 0 10px 0;font-size:13px;color:#a1a7c4;">Seu link de acesso vitalício:</p>
        <a href="${accessLink}" style="display:inline-block;background:#E31C25;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;">
          Assistir Agora
        </a>
        <p style="margin:12px 0 0 0;font-size:12px;word-break:break-all;color:#cbd5e1;">${accessLink}</p>
      </div>
      <p style="font-size:12px;color:#94a3b8;">Qualquer dúvida, basta responder este e-mail ou falar conosco pelo WhatsApp.</p>
    </div>
  `;

  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: `Acesso Liberado: ${title} — Moments Séries`,
      html,
    }),
  });

  if (!resp.ok) {
    console.warn('[Resend] Erro ao enviar email:', resp.status, await resp.text().catch(() => ''));
    return { sent: false, id: null };
  }
  const json: any = await resp.json().catch(() => ({}));
  return { sent: true, id: json?.id || null };
}

export async function finalizeOrderPayment(pool: any, order: any) {
  await pool.query(
    "UPDATE public.orders SET payment_status = 'completed', updated_at = now() WHERE id = $1",
    [order.id]
  );

  const existing = await pool.query('SELECT id FROM public.purchases WHERE order_id = $1 LIMIT 1', [order.id]);
  const { link, title } = await resolveAccessLink(pool, order.series_id);

  if (existing.rows.length === 0) {
    await pool.query(
      `INSERT INTO public.purchases (id, user_id, series_id, order_id, access_link, purchased_at, access_token, access_count)
       VALUES ($1, $2, $3, $4, $5, now(), $6, 0)`,
      [
        crypto.randomUUID(),
        order.user_id || null,
        order.series_id,
        order.id,
        link,
        crypto.randomBytes(24).toString('hex'),
      ]
    );
  }

  if (order.email_status !== 'sent' && order.customer_email) {
    const emailRes = await sendAccessEmail(order.customer_email, order.customer_name, title, link);
    await pool.query(
      'UPDATE public.orders SET email_status = $1, resend_email_id = $2, updated_at = now() WHERE id = $3',
      [emailRes.sent ? 'sent' : 'failed', emailRes.id, order.id]
    );
  }
}

export default async function handler(req: any, res: any) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const fnName = String(req.query?.name || '');
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

  try {
    const pool = getPool();
    // 1. CREATE PIX PAYMENT
    if (fnName === 'create-pix-payment') {
      const {
        seriesId,
        items,
        totalAmount: requestedTotal,
        customerName,
        customerEmail,
        customerPhone,
        customerCpf,
        couponCode,
        marketing = {},
      } = body;

      if (!seriesId || !customerEmail) {
        return res.status(400).json({ success: false, error: 'Dados obrigatórios ausentes (seriesId, customerEmail).' });
      }

      // Calcular preço real do banco
      let finalAmount = Number(requestedTotal || 0);
      let itemTitle = 'Série Moments';

      const sRes = await pool.query('SELECT id, title, price FROM public.series WHERE id = $1 LIMIT 1', [seriesId]);
      if (sRes.rows[0]) {
        itemTitle = sRes.rows[0].title;
        if (!finalAmount) finalAmount = Number(sRes.rows[0].price);
      } else {
        const aRes = await pool.query('SELECT id, title, price FROM public.animes WHERE id = $1 LIMIT 1', [seriesId]);
        if (aRes.rows[0]) {
          itemTitle = aRes.rows[0].title;
          if (!finalAmount) finalAmount = Number(aRes.rows[0].price);
        }
      }

      // Aplicar cupom se enviado
      if (couponCode) {
        const cRes = await pool.query(
          'SELECT * FROM public.coupons WHERE upper(code) = upper($1) AND active = true LIMIT 1',
          [String(couponCode).trim()]
        );
        const coupon = cRes.rows[0];
        if (coupon && !requestedTotal) {
          if (coupon.discount_type === 'percentage') {
            finalAmount = Math.max(0.5, finalAmount * (1 - Number(coupon.discount_value) / 100));
          } else {
            finalAmount = Math.max(0.5, finalAmount - Number(coupon.discount_value));
          }
        }
      }

      finalAmount = Number(finalAmount.toFixed(2));
      const mpToken = process.env.MERCADO_PAGO_ACCESS_TOKEN;
      if (!mpToken) {
        return res.status(500).json({
          success: false,
          error: 'MERCADO_PAGO_ACCESS_TOKEN não configurado nas variáveis de ambiente da Vercel.',
        });
      }

      const orderId = crypto.randomUUID();
      const orderToken = crypto.randomBytes(24).toString('hex');
      const host = req.headers?.host ? `https://${req.headers.host}` : 'https://www.momentsseries.com.br';

      const mpPayload: any = {
        transaction_amount: finalAmount,
        description: Array.isArray(items) && items.length > 1
          ? `Moments Séries (${items.length} títulos)`
          : `Moments Séries - ${itemTitle}`.slice(0, 200),
        payment_method_id: 'pix',
        external_reference: orderId,
        notification_url: `${host}/api/webhook-mercadopago`,
        payer: {
          email: String(customerEmail).trim(),
          first_name: String(customerName || 'Cliente').split(' ')[0],
          last_name: String(customerName || 'Moments').split(' ').slice(1).join(' ') || 'Moments',
        },
      };

      const mpResp = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mpToken}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': orderId,
        },
        body: JSON.stringify(mpPayload),
      });

      const mpData: any = await mpResp.json();
      if (!mpResp.ok) {
        console.error('[create-pix-payment] Mercado Pago error:', mpData);
        return res.status(400).json({
          success: false,
          error: mpData?.message || 'Erro ao gerar PIX no Mercado Pago.',
        });
      }

      const pixQrCode = mpData?.point_of_interaction?.transaction_data?.qr_code || '';
      const pixQrCodeBase64 = mpData?.point_of_interaction?.transaction_data?.qr_code_base64 || '';

      await pool.query(
        `INSERT INTO public.orders (
          id, series_id, total_amount, payment_method, payment_status,
          mp_payment_id, pix_qr_code, pix_qr_code_base64, pix_code,
          customer_name, customer_email, customer_cpf, customer_phone,
          order_token, email_status, utm_source, utm_medium, utm_campaign,
          utm_content, utm_term, landing_page, referrer, created_at, updated_at
        ) VALUES (
          $1, $2, $3, 'pix', 'pending',
          $4, $5, $6, $5,
          $7, $8, $9, $10,
          $11, 'pending', $12, $13, $14,
          $15, $16, $17, $18, now(), now()
        )`,
        [
          orderId,
          seriesId,
          finalAmount,
          String(mpData.id || ''),
          pixQrCode,
          pixQrCodeBase64,
          String(customerName || 'Cliente'),
          String(customerEmail).trim(),
          String(customerCpf || ''),
          String(customerPhone || ''),
          orderToken,
          marketing.utm_source || null,
          marketing.utm_medium || null,
          marketing.utm_campaign || null,
          marketing.utm_content || null,
          marketing.utm_term || null,
          marketing.landing_page || null,
          marketing.referrer || null,
        ]
      );

      return res.status(200).json({
        success: true,
        orderId,
        orderToken,
        paymentId: String(mpData.id || ''),
        pixQrCode,
        pixQrCodeBase64,
        totalAmount: finalAmount,
      });
    }

    // 2. CHECK PAYMENT STATUS
    if (fnName === 'check-payment-status') {
      const { orderId, orderToken } = body;
      if (!orderId && !orderToken) {
        return res.status(400).json({ status: 'error', error: 'orderId ou orderToken obrigatório.' });
      }

      const oRes = orderId
        ? await pool.query('SELECT * FROM public.orders WHERE id = $1 LIMIT 1', [orderId])
        : await pool.query('SELECT * FROM public.orders WHERE order_token = $1 LIMIT 1', [orderToken]);

      const order = oRes.rows[0];
      if (!order) {
        return res.status(404).json({ status: 'not_found', error: 'Pedido não encontrado.' });
      }

      if (order.payment_status === 'completed') {
        return res.status(200).json({ status: 'completed', orderId: order.id });
      }

      // Consulta ao vivo no Mercado Pago se tiver mp_payment_id e token configurado
      const mpToken = process.env.MERCADO_PAGO_ACCESS_TOKEN;
      if (mpToken && order.mp_payment_id) {
        const mpResp = await fetch(`https://api.mercadopago.com/v1/payments/${order.mp_payment_id}`, {
          headers: { Authorization: `Bearer ${mpToken}` },
        });
        if (mpResp.ok) {
          const mpData: any = await mpResp.json();
          if (mpData.status === 'approved') {
            await finalizeOrderPayment(pool, order);
            return res.status(200).json({ status: 'completed', orderId: order.id });
          }
          if (mpData.status === 'rejected' || mpData.status === 'cancelled') {
            await pool.query("UPDATE public.orders SET payment_status = 'failed', updated_at = now() WHERE id = $1", [order.id]);
            return res.status(200).json({ status: 'failed', orderId: order.id });
          }
        }
      }

      return res.status(200).json({ status: order.payment_status || 'pending', orderId: order.id });
    }

    // 3. RESEND ACCESS EMAIL
    if (fnName === 'resend-access-email') {
      const admin = verifyAdminToken(req.headers?.authorization);
      if (!admin) return res.status(401).json({ success: false, error: 'Apenas administradores podem reenviar e-mails.' });

      const { orderId } = body;
      const oRes = await pool.query('SELECT * FROM public.orders WHERE id = $1 LIMIT 1', [orderId]);
      const order = oRes.rows[0];
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });

      const { link, title } = await resolveAccessLink(pool, order.series_id);
      if (!process.env.RESEND_API_KEY) {
        return res.status(400).json({ success: false, error: 'RESEND_API_KEY não configurada na Vercel.' });
      }

      const emailRes = await sendAccessEmail(order.customer_email, order.customer_name, title, link);
      await pool.query(
        'UPDATE public.orders SET email_status = $1, resend_email_id = $2, updated_at = now() WHERE id = $3',
        [emailRes.sent ? 'sent' : 'failed', emailRes.id, order.id]
      );

      return res.status(200).json({ success: emailRes.sent, error: emailRes.sent ? null : 'Falha no envio via Resend.' });
    }

    // 4. TOGGLE MAINTENANCE
    if (fnName === 'toggle-maintenance') {
      const admin = verifyAdminToken(req.headers?.authorization);
      if (!admin) return res.status(401).json({ success: false, error: 'Não autorizado.' });

      const enabled = Boolean(body.enabled);
      await pool.query(
        `INSERT INTO public.site_settings (key, value, updated_at)
         VALUES ('maintenance_mode', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [enabled ? 'true' : 'false']
      );
      return res.status(200).json({ success: true, enabled });
    }

    // 5. SEND NEWSLETTER
    if (fnName === 'send-newsletter') {
      const admin = verifyAdminToken(req.headers?.authorization);
      if (!admin) return res.status(401).json({ success: false, error: 'Não autorizado.' });
      if (!process.env.RESEND_API_KEY) {
        return res.status(400).json({ success: false, error: 'RESEND_API_KEY não configurada na Vercel.' });
      }

      const { subject, html, recipients = [] } = body;
      let sent = 0;
      const from = process.env.EMAIL_FROM || 'Moments Séries <acesso@momentsseries.com.br>';
      for (const email of recipients.slice(0, 100)) {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [email], subject, html }),
        });
        if (r.ok) sent++;
      }
      return res.status(200).json({ success: true, sent });
    }

    // 6. META CAPI / META TEST
    if (fnName === 'meta-capi' || fnName === 'meta-test-connection') {
      const settingsRes = await pool.query(
        "SELECT key, value FROM public.site_settings WHERE key IN ('meta_pixel_id', 'meta_access_token')"
      );
      const map: Record<string, string> = {};
      settingsRes.rows.forEach((r: any) => { map[r.key] = r.value; });

      if (!map.meta_pixel_id || !map.meta_access_token) {
        return res.status(200).json({ success: false, message: 'Meta Pixel/Token não configurados.' });
      }

      if (fnName === 'meta-test-connection') {
        return res.status(200).json({ success: true, pixel_id: map.meta_pixel_id });
      }

      return res.status(200).json({ success: true });
    }

    return res.status(404).json({ error: `Função não encontrada: ${fnName}` });
  } catch (err: any) {
    console.error(`[api/functions/${fnName}] Error:`, err);
    return res.status(500).json({ success: false, error: err?.message || 'Erro interno na função' });
  }
}
