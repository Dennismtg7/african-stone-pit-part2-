import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { COIN_PACKS, STARTING_COINS } from './constants.js';
import { firebaseConfigured, getDb } from './db.js';

const phonePattern = /^2547\d{8}$/;

function verifyWebhookSignature(rawBody, signatureHeader, challengeHeader, secret) {
  if (!secret) return false;
  if (challengeHeader) {
    const a = Buffer.from(String(challengeHeader));
    const b = Buffer.from(String(secret));
    return a.length === b.length && timingSafeEqual(a, b);
  }
  if (!signatureHeader || !rawBody) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = String(signatureHeader).replace(/^sha256=/i, '').trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireRegisteredAccount(req, res, next) {
  if (req.isGuest) {
    return res.status(403).json({ error: 'Sign in with a full account to access the coin shop' });
  }
  next();
}

export function installPaymentRoutes(app, { store, authService }) {
  // Webhook callback must verify provider signature/challenge over the exact raw body before processing
  app.post('/api/payments/webhook', async (req, res, next) => {
    try {
      const secret = process.env.INTASEND_WEBHOOK_SECRET || process.env.INTASEND_SECRET_KEY;
      if (!secret) {
        return res.status(503).json({ error: 'Payment webhook verification is not configured' });
      }
      if (!Buffer.isBuffer(req.rawBody)) {
        return res.status(400).json({ error: 'Raw JSON request body is required' });
      }
      const valid = verifyWebhookSignature(
        req.rawBody,
        req.get('x-intasend-signature'),
        req.get('challenge'),
        secret
      );
      if (!valid) {
        return res.status(401).json({ error: 'Invalid payment provider signature' });
      }

      const invoiceId = req.body?.invoice_id || req.body?.id || req.body?.invoice?.id;
      const state = String(req.body?.state || '').toLowerCase();
      const itemId = String(req.body?.itemId || '');
      const pack = COIN_PACKS.get(itemId);
      const outcome = await store.recordWebhookPayment({
        invoiceId,
        state,
        userId: req.body?.userId,
        coinAmount: pack?.amount || 0
      });
      res.json({ received: true, ...outcome });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api/payments', authService.requireAuth, requireRegisteredAccount);

  app.post('/api/payments', async (req, res, next) => {
    let paymentRef;
    try {
      const item = COIN_PACKS.get(String(req.body?.itemId || ''));
      const phone = String(req.body?.phone || '').replace(/\s/g, '');
      if (!item || !phonePattern.test(phone)) {
        return res.status(400).json({ error: 'Select a valid coin pack and Kenyan mobile number' });
      }
      if (!process.env.INTASEND_SECRET_KEY || !firebaseConfigured) {
        return res.status(503).json({ error: 'Mobile money payments are not configured on this server' });
      }

      const db = getDb();
      const payments = db.collection('payments');
      paymentRef = payments.doc(randomUUID());
      await paymentRef.create({
        userId: req.userId,
        itemId: req.body.itemId,
        status: 'pending',
        providerInvoiceId: null,
        createdAt: new Date(),
        completedAt: null
      });

      const response = await fetch(`${process.env.INTASEND_API_URL || 'https://sandbox.intasend.com'}/api/v1/payment/mpesa-stk-push/`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.INTASEND_SECRET_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          amount: item.price,
          currency: 'KES',
          email: req.userEmail,
          phone_number: phone,
          narrative: 'Stone Pit coin purchase'
        })
      });
      const result = await response.json();
      if (!response.ok || !(result.id || result.invoice?.id)) {
        await paymentRef.update({ status: 'failed' });
        return res.status(502).json({ error: result.message || 'Payment provider rejected the request' });
      }
      await paymentRef.update({ providerInvoiceId: String(result.id || result.invoice.id) });
      res.status(201).json({ paymentId: paymentRef.id, status: 'pending' });
    } catch (error) {
      if (paymentRef) {
        await paymentRef.update({ status: 'failed' }).catch(() => {});
      }
      next(error);
    }
  });

  app.get('/api/payments/:id', async (req, res, next) => {
    try {
      if (!process.env.INTASEND_SECRET_KEY || !firebaseConfigured) {
        return res.status(503).json({ error: 'Mobile money payments are not configured on this server' });
      }
      const db = getDb();
      const paymentRef = db.collection('payments').doc(req.params.id);
      const paymentSnapshot = await paymentRef.get();
      if (!paymentSnapshot.exists || paymentSnapshot.data().userId !== req.userId) {
        return res.status(404).json({ error: 'Payment not found' });
      }
      const payment = paymentSnapshot.data();
      if (payment.status !== 'pending') return res.json({ status: payment.status });
      if (!payment.providerInvoiceId) {
        return res.status(503).json({ error: 'Payment status is not available yet' });
      }
      const response = await fetch(`${process.env.INTASEND_API_URL || 'https://sandbox.intasend.com'}/api/v1/payment/${encodeURIComponent(payment.providerInvoiceId)}/status/`, {
        headers: { Authorization: `Bearer ${process.env.INTASEND_SECRET_KEY}` }
      });
      const result = await response.json();
      if (!response.ok) return res.status(502).json({ error: result.message || 'Could not check payment status' });
      const completed = result.state === 'completed';
      const failed = result.state === 'failed';
      if (!completed && !failed) return res.json({ status: 'pending' });

      await db.runTransaction(async transaction => {
        const latest = await transaction.get(paymentRef);
        if (!latest.exists || latest.data().status !== 'pending') return;
        const userRef = db.collection('users').doc(req.userId);
        if (completed) {
          const item = COIN_PACKS.get(latest.data().itemId);
          const userSnapshot = await transaction.get(userRef);
          transaction.update(paymentRef, { status: 'completed', completedAt: new Date() });
          transaction.set(userRef, { coins: (userSnapshot.data()?.coins ?? STARTING_COINS) + item.amount }, { merge: true });
        } else {
          transaction.update(paymentRef, { status: 'failed' });
        }
      });
      return res.json({ status: completed ? 'completed' : 'failed' });
    } catch (error) {
      next(error);
    }
  });
}
