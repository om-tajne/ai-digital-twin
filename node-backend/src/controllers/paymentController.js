const Razorpay = require('razorpay');
const crypto = require('crypto');
const db = require('../db');

let razorpay;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
  razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
} else {
  console.warn('⚠️ Razorpay keys are missing. Payment features will not work.');
}

function isValidSignature(expectedHex, receivedHex) {
  if (!expectedHex || !receivedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const receivedBuf = Buffer.from(String(receivedHex), 'utf8');
  return (
    expectedBuf.length === receivedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, receivedBuf)
  );
}

// ============================================================
// CREATE RAZORPAY ORDER
// ============================================================
const createOrder = async (req, res) => {
  try {
    const requestedStudentId = req.body.student_id || req.user?.student_id;
    const student_id = requestedStudentId;

    if (!student_id) {
      return res.status(400).json({
        success: false,
        message: 'student_id is required',
      });
    }

    if (req.user?.student_id && String(req.user.student_id) !== String(student_id)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: cannot create payment order for another student',
      });
    }

    if (!razorpay) {
      // Development / test fallback when Razorpay keys are not set
      const mockOrderId = `order_test_${Date.now()}`;
      await db.query(
        `
        INSERT INTO payments (
          payment_id,
          student_id,
          razorpay_order_id,
          amount,
          currency,
          status
        )
        VALUES (
          gen_random_uuid(),
          $1,
          $2,
          $3,
          $4,
          'created'
        )
        `,
        [student_id, mockOrderId, 49900, 'INR']
      );

      return res.status(200).json({
        success: true,
        orderId: mockOrderId,
        amount: 49900,
        currency: 'INR',
        keyId: 'rzp_test_devMode',
        mockMode: true,
      });
    }

    // Create Razorpay order
    const options = {
      amount: 49900, // ₹499 in paise
      currency: 'INR',
      receipt: `receipt_${Date.now()}`,
    };

    const order = await razorpay.orders.create(options);

    // Save payment/order in database
    await db.query(
      `
      INSERT INTO payments (
        payment_id,
        student_id,
        razorpay_order_id,
        amount,
        currency,
        status
      )
      VALUES (
        gen_random_uuid(),
        $1,
        $2,
        $3,
        $4,
        $5
      )
      `,
      [
        student_id,
        order.id,
        order.amount,
        order.currency,
        'created',
      ]
    );

    return res.status(200).json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error('Razorpay order creation error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to create Razorpay order',
      error: error.message,
    });
  }
};

// ============================================================
// VERIFY RAZORPAY PAYMENT
// ============================================================
const verifyPayment = async (req, res) => {
  let client;

  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    if (
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature
    ) {
      return res.status(400).json({
        success: false,
        message: 'Payment details are required',
      });
    }

    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) {
      return res.status(500).json({
        success: false,
        message: 'Razorpay secret is not configured',
      });
    }

    const generatedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (!isValidSignature(generatedSignature, razorpay_signature)) {
      return res.status(400).json({
        success: false,
        message: 'Payment verification failed',
      });
    }

    client = await db.pool.connect();
    await client.query('BEGIN');

    const orderLookup = await client.query(
      `SELECT student_id
       FROM payments
       WHERE razorpay_order_id = $1`,
      [razorpay_order_id]
    );

    if (orderLookup.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({
        success: false,
        message: 'Payment order not found in database',
      });
    }

    const ownerStudentId = orderLookup.rows[0].student_id;
    if (
      req.user?.student_id &&
      ownerStudentId &&
      String(req.user.student_id) !== String(ownerStudentId)
    ) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        success: false,
        message: "Forbidden: cannot verify another student's payment",
      });
    }

    await client.query(
      `UPDATE payments
       SET razorpay_payment_id = $1,
           razorpay_signature = $2,
           status = 'paid',
           updated_at = NOW()
       WHERE razorpay_order_id = $3`,
      [
        razorpay_payment_id,
        razorpay_signature,
        razorpay_order_id,
      ]
    );

    if (ownerStudentId) {
      await client.query(
        `UPDATE students
         SET is_pro = TRUE
         WHERE student_id = $1`,
        [ownerStudentId]
      );
    }

    await client.query('COMMIT');

    return res.status(200).json({
      success: true,
      message: 'Payment verified and Pro activated successfully',
      paymentId: razorpay_payment_id,
      orderId: razorpay_order_id,
      is_pro: true,
    });
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }

    console.error('Payment verification error:', error);

    return res.status(500).json({
      success: false,
      message: 'Payment verification failed',
      error: error.message,
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};

// ============================================================
// RAZORPAY WEBHOOK HANDLER
// ============================================================
const handleWebhook = async (req, res) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      return res.status(500).json({ success: false, message: 'Webhook secret not configured' });
    }

    const signature = req.headers['x-razorpay-signature'];
    if (!signature) {
      return res.status(400).json({ success: false, message: 'Missing signature' });
    }

    const body = req.rawBody ? req.rawBody : JSON.stringify(req.body);
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(body)
      .digest('hex');

    if (!isValidSignature(expectedSignature, signature)) {
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    const event = req.body;

    if (event.event === 'payment.captured' || event.event === 'payment.authorized') {
      const paymentEntity = event.payload.payment.entity;
      const orderId = paymentEntity.order_id;
      const paymentId = paymentEntity.id;

      const updateRes = await db.query(
        `UPDATE payments
         SET status = $1, razorpay_payment_id = $2, updated_at = NOW()
         WHERE razorpay_order_id = $3
         RETURNING student_id`,
        ['paid', paymentId, orderId]
      );

      if (updateRes.rows.length > 0 && updateRes.rows[0].student_id) {
        await db.query(
          `UPDATE students
           SET is_pro = TRUE
           WHERE student_id = $1`,
          [updateRes.rows[0].student_id]
        );
      }
    } else if (event.event === 'payment.failed') {
      const paymentEntity = event.payload.payment.entity;
      const orderId = paymentEntity.order_id;

      const updateRes = await db.query(
        `UPDATE payments
         SET status = $1, updated_at = NOW()
         WHERE razorpay_order_id = $2
         RETURNING student_id`,
        ['failed', orderId]
      );

      if (updateRes.rows.length > 0 && updateRes.rows[0].student_id) {
        await db.query(
          `UPDATE students
           SET is_pro = FALSE
           WHERE student_id = $1`,
          [updateRes.rows[0].student_id]
        );
      }
    }

    return res.status(200).json({ status: 'ok' });
  } catch (error) {
    console.error('Webhook error:', error);
    return res.status(500).json({ success: false, message: 'Webhook processing failed', error: error.message });
  }
};

module.exports = {
  createOrder,
  verifyPayment,
  handleWebhook,
};