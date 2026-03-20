'use strict';

const express = require('express');
const router = express.Router();
const asyncHandler = require('../middleware/asyncHandler');
const ctrl = require('../controllers/outreachController');

/**
 * Outreach Agent Routes
 *
 * Campagne beheer:
 *   POST   /api/outreach/campagne/start      - Start outreach campagne
 *   POST   /api/outreach/antwoorden/verwerk  - Verwerk inbox antwoorden
 *   POST   /api/outreach/automatisch/start   - Start automatisch systeem
 *   POST   /api/outreach/automatisch/stop    - Stop automatisch systeem
 *
 * Data:
 *   GET    /api/outreach/leads               - Alle leads (lokaal)
 *   GET    /api/outreach/leads/sheet         - Alle leads (Google Sheets)
 *   GET    /api/outreach/statistieken        - Campagne statistieken
 *
 * Testen:
 *   POST   /api/outreach/test/smtp           - Test SMTP verbinding
 *   POST   /api/outreach/test/imap           - Test IMAP verbinding
 *
 * Beheer:
 *   DELETE /api/outreach/reset               - Reset lokale data
 */

// Campagne
router.post('/campagne/start', asyncHandler(ctrl.startCampagne));
router.post('/antwoorden/verwerk', asyncHandler(ctrl.verwerkAntwoorden));
router.post('/automatisch/start', asyncHandler(ctrl.startAutomatisch));
router.post('/automatisch/stop', asyncHandler(ctrl.stopAutomatisch));

// Data
router.get('/leads', asyncHandler(ctrl.haalLeads));
router.get('/leads/sheet', asyncHandler(ctrl.haalLeadsSheet));
router.get('/statistieken', asyncHandler(ctrl.haalStatistieken));

// Testen
router.post('/test/smtp', asyncHandler(ctrl.testSmtp));
router.post('/test/imap', asyncHandler(ctrl.testImap));

// Beheer
router.delete('/reset', asyncHandler(ctrl.resetLeads));

module.exports = router;
