const express = require('express');

const router = express.Router();

const paymentController = require('../controllers/paymentController');
const { requireAuth } = require('../middleware/auth');

router.post('/create-order', requireAuth(['student']), paymentController.createOrder);

router.post('/verify', requireAuth(['student']), paymentController.verifyPayment);
router.post('/webhook', paymentController.handleWebhook);

module.exports = router;