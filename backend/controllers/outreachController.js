'use strict';

const outreachAgent = require('../agents/outreachAgent');
const spreadsheet = require('../agents/spreadsheetAgent');
const leadStore = require('../data/leadStore');
const emailAgent = require('../agents/emailAgent');
const replyMonitor = require('../agents/replyMonitorAgent');

/**
 * Outreach Controller - verwerkt API verzoeken voor de outreach agent.
 */

/**
 * POST /api/outreach/campagne/start
 * Start een nieuwe outreach campagne.
 */
async function startCampagne(req, res) {
  const {
    doelgroep = {},
    context = {},
    maxLeadsPerRun = 10,
    droogRun = false,
  } = req.body;

  if (!doelgroep.jobTitles?.length && !doelgroep.industries?.length) {
    return res.status(400).json({
      success: false,
      message: 'Geef minimaal jobTitles of industries op in doelgroep',
    });
  }

  const resultaat = await outreachAgent.startCampagne({
    doelgroep,
    context,
    maxLeadsPerRun,
    droogRun,
  });

  res.json({
    success: true,
    message: `Campagne klaar: ${resultaat.nieuw} nieuwe leads gecontacteerd`,
    data: resultaat,
  });
}

/**
 * POST /api/outreach/antwoorden/verwerk
 * Controleert inbox en verwerkt nieuwe antwoorden.
 */
async function verwerkAntwoorden(req, res) {
  const { context = {} } = req.body;

  const resultaat = await outreachAgent.verwerkAntwoorden(context);

  res.json({
    success: true,
    message: `${resultaat.verwerkt} antwoord(en) verwerkt`,
    data: resultaat,
  });
}

/**
 * POST /api/outreach/automatisch/start
 * Start automatische polling van inbox.
 */
async function startAutomatisch(req, res) {
  const { replyCheckIntervalMinuten = 30, context = {} } = req.body;

  if (outreachAgent.isActief()) {
    return res.status(400).json({
      success: false,
      message: 'Automatisch systeem is al actief. Gebruik /stop eerst.',
    });
  }

  outreachAgent.startAutomatisch({ replyCheckIntervalMinuten, context });

  res.json({
    success: true,
    message: `Automatisch antwoorden checken gestart (elke ${replyCheckIntervalMinuten} minuten)`,
  });
}

/**
 * POST /api/outreach/automatisch/stop
 * Stopt automatische polling.
 */
async function stopAutomatisch(req, res) {
  outreachAgent.stopAutomatisch();
  res.json({ success: true, message: 'Automatisch systeem gestopt' });
}

/**
 * GET /api/outreach/leads
 * Haalt alle leads op (lokale store).
 */
async function haalLeads(req, res) {
  const { status, limit = 100, offset = 0 } = req.query;

  let leads = status
    ? leadStore.haalLeadsPerStatus(status)
    : leadStore.haalAlleLeads();

  const totaal = leads.length;
  leads = leads
    .sort((a, b) => new Date(b.bijgewerkt || 0) - new Date(a.bijgewerkt || 0))
    .slice(Number(offset), Number(offset) + Number(limit));

  res.json({
    success: true,
    totaal,
    data: leads,
  });
}

/**
 * GET /api/outreach/statistieken
 * Geeft een overzicht van campagne-statistieken.
 */
async function haalStatistieken(req, res) {
  const lokaal = leadStore.haalStats();

  let sheets = null;
  try {
    sheets = await spreadsheet.haalStatistikenOp();
  } catch {
    // Google Sheets optioneel
  }

  res.json({
    success: true,
    data: {
      lokaal,
      sheets,
      automatischActief: outreachAgent.isActief(),
    },
  });
}

/**
 * POST /api/outreach/test/smtp
 * Test de SMTP verbinding.
 */
async function testSmtp(req, res) {
  await emailAgent.testVerbinding();
  res.json({ success: true, message: 'SMTP verbinding werkt' });
}

/**
 * POST /api/outreach/test/imap
 * Test de IMAP verbinding.
 */
async function testImap(req, res) {
  const resultaat = await replyMonitor.testVerbinding();
  res.json({ success: true, message: 'IMAP verbinding werkt', data: resultaat });
}

/**
 * GET /api/outreach/leads/sheet
 * Haalt alle leads op uit Google Sheets.
 */
async function haalLeadsSheet(req, res) {
  const leads = await spreadsheet.haalAlleLeadsOp();
  res.json({ success: true, totaal: leads.length, data: leads });
}

/**
 * DELETE /api/outreach/reset
 * Reset alle lokale lead data (voorzichtig!).
 */
async function resetLeads(req, res) {
  const { bevestig } = req.body;
  if (bevestig !== 'JA_VERWIJDER_ALLES') {
    return res.status(400).json({
      success: false,
      message: 'Stuur { "bevestig": "JA_VERWIJDER_ALLES" } om te resetten',
    });
  }
  leadStore.reset();
  res.json({ success: true, message: 'Lokale lead data gereset' });
}

module.exports = {
  startCampagne,
  verwerkAntwoorden,
  startAutomatisch,
  stopAutomatisch,
  haalLeads,
  haalStatistieken,
  testSmtp,
  testImap,
  haalLeadsSheet,
  resetLeads,
};
