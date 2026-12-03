const express = require('express');

const router = express.Router();

const studentController = require('../controllers/studentController');
const paymentRoutes = require('./paymentRoutes');
const { requireAuth } = require('../middleware/auth');

router.get('/students', requireAuth(['student']), studentController.getStudents);

router.post('/students', studentController.createStudent);

router.post('/login', studentController.loginStudent);

router.get('/students/:student_id/top-struggles', requireAuth(['student']), studentController.getTopStruggles);
router.get('/guardian/dashboard/:student_id', requireAuth(['guardian']), studentController.getGuardianDashboard);
router.get('/guardian/students', requireAuth(['guardian']), studentController.getGuardianStudents);

router.use('/payment', paymentRoutes);

module.exports = router;
