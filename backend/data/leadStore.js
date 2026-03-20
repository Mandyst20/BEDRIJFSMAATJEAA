'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Lokale lead opslag in JSON formaat (backup naast Google Sheets).
 * Opgeslagen in backend/data/leads.json (staat in .gitignore).
 */

const LEADS_FILE = path.join(__dirname, 'leads.json');
const META_FILE = path.join(__dirname, 'meta.json');

function _laadLeads() {
  if (!fs.existsSync(LEADS_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(LEADS_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function _slaLeadsOp(leads) {
  fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2), 'utf-8');
}

function _laadMeta() {
  if (!fs.existsSync(META_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(META_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function _slaMeta(meta) {
  fs.writeFileSync(META_FILE, JSON.stringify(meta, null, 2), 'utf-8');
}

/**
 * Voegt een lead toe aan de lokale store.
 * @param {object} lead - Lead data met minimaal `email`
 */
function voegLeadToe(lead) {
  if (!lead.email) throw new Error('Lead heeft geen e-mailadres');
  const leads = _laadLeads();
  leads[lead.email.toLowerCase()] = {
    ...lead,
    aangemaakt: lead.aangemaakt || new Date().toISOString(),
    bijgewerkt: new Date().toISOString(),
  };
  _slaLeadsOp(leads);
}

/**
 * Werkt een bestaande lead bij.
 * @param {string} email
 * @param {object} updates
 */
function werkLeadBij(email, updates) {
  const leads = _laadLeads();
  const key = email.toLowerCase();
  if (!leads[key]) return false;
  leads[key] = { ...leads[key], ...updates, bijgewerkt: new Date().toISOString() };
  _slaLeadsOp(leads);
  return true;
}

/**
 * Haalt een lead op via e-mailadres.
 */
function haalLeadOpEmail(email) {
  const leads = _laadLeads();
  return leads[email.toLowerCase()] || null;
}

/**
 * Geeft een Set van alle bekende e-mailadressen.
 */
function haalAlleEmails() {
  return Object.keys(_laadLeads());
}

/**
 * Geeft alle leads als array.
 */
function haalAlleLeads() {
  return Object.values(_laadLeads());
}

/**
 * Geeft leads per status.
 */
function haalLeadsPerStatus(status) {
  return haalAlleLeads().filter((l) => l.status === status);
}

/**
 * Geeft statistieken.
 */
function haalStats() {
  const leads = haalAlleLeads();
  const stats = {
    totaal: leads.length,
    verstuurd: 0,
    geen_interesse: 0,
    lichte_interesse: 0,
    veel_interesse: 0,
    klaar_klant: 0,
    followUps: 0,
    alerts: 0,
  };
  for (const l of leads) {
    if (l.emailVerstuurdOp) stats.verstuurd++;
    if (l.followUpOp) stats.followUps++;
    if (l.alertVerstuurd === 'Ja') stats.alerts++;
    const s = l.status || 'nieuw';
    if (s in stats) stats[s]++;
  }
  return stats;
}

/**
 * Slaat de datum op van de laatste IMAP check.
 */
function slaLaatsteCheckDatumOp(datum) {
  const meta = _laadMeta();
  meta.laatsteImapCheck = datum instanceof Date ? datum.toISOString() : datum;
  _slaMeta(meta);
}

/**
 * Haalt de datum op van de laatste IMAP check.
 * @returns {Date|null}
 */
function haalLaatsteCheckDatum() {
  const meta = _laadMeta();
  return meta.laatsteImapCheck ? new Date(meta.laatsteImapCheck) : null;
}

/**
 * Verwijdert alle leads (reset).
 */
function reset() {
  _slaLeadsOp({});
  _slaMeta({});
}

module.exports = {
  voegLeadToe,
  werkLeadBij,
  haalLeadOpEmail,
  haalAlleEmails,
  haalAlleLeads,
  haalLeadsPerStatus,
  haalStats,
  slaLaatsteCheckDatumOp,
  haalLaatsteCheckDatum,
  reset,
};
