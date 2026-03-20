'use strict';

const { google } = require('googleapis');
const path = require('path');
const fs = require('fs');

/**
 * Spreadsheet Agent - beheert Google Sheets voor lead-tracking.
 *
 * Kolommen in het Google Sheet:
 * A: Lead ID | B: Naam | C: Bedrijf | D: E-mail | E: Telefoon
 * F: LinkedIn | G: Sector | H: Stad | I: Functie | J: Website
 * K: Cold Email Verstuurd (datum) | L: Status | M: Score
 * N: Antwoord Ontvangen (datum) | O: Antwoord Tekst
 * P: Samenvatting Analyse | Q: Aanbeveling
 * R: Follow-up Verstuurd (datum) | S: Ondernemer Gealerteerd | T: Notities
 */

const KOLOMMEN = [
  'Lead ID', 'Naam', 'Bedrijf', 'E-mail', 'Telefoon',
  'LinkedIn', 'Sector', 'Stad', 'Functie', 'Website',
  'Cold Email Verstuurd', 'Status', 'Score',
  'Antwoord Ontvangen', 'Antwoord Tekst',
  'Samenvatting Analyse', 'Aanbeveling',
  'Follow-up Verstuurd', 'Alert Verstuurd', 'Notities',
];

let _sheets = null;

async function getSheetsClient() {
  if (_sheets) return _sheets;

  const serviceAccountKey = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  const serviceAccountFile = process.env.GOOGLE_SERVICE_ACCOUNT_FILE;

  let credentials;

  if (serviceAccountKey) {
    // JSON string in environment variabele
    credentials = JSON.parse(serviceAccountKey);
  } else if (serviceAccountFile) {
    // Pad naar JSON bestand
    const absPath = path.resolve(serviceAccountFile);
    credentials = JSON.parse(fs.readFileSync(absPath, 'utf-8'));
  } else {
    throw new Error(
      'GOOGLE_SERVICE_ACCOUNT_KEY of GOOGLE_SERVICE_ACCOUNT_FILE ontbreekt in .env'
    );
  }

  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  _sheets = google.sheets({ version: 'v4', auth });
  return _sheets;
}

function getSpreadsheetId() {
  const id = process.env.GOOGLE_SHEETS_ID;
  if (!id) throw new Error('GOOGLE_SHEETS_ID ontbreekt in .env');
  return id;
}

function getSheetNaam() {
  return process.env.GOOGLE_SHEETS_TABBLAD || 'Leads';
}

/**
 * Initialiseert het Google Sheet met headers als het leeg is.
 */
async function initialiseerSheet() {
  const sheets = await getSheetsClient();
  const spreadsheetId = getSpreadsheetId();
  const sheetNaam = getSheetNaam();

  // Controleer of header al bestaat
  const check = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetNaam}!A1:T1`,
  });

  if (check.data.values && check.data.values.length > 0) {
    return; // Headers bestaan al
  }

  // Schrijf headers + stijl
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${sheetNaam}!A1:T1`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [KOLOMMEN] },
  });

  // Maak header vet en met kleur
  const sheetId = await _getSheetId(sheets, spreadsheetId, sheetNaam);
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.145, green: 0.392, blue: 0.925 },
                textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat)',
          },
        },
        {
          updateSheetProperties: {
            properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
            fields: 'gridProperties.frozenRowCount',
          },
        },
      ],
    },
  });
}

/**
 * Voegt een nieuwe lead toe aan het Google Sheet.
 * @param {object} lead
 * @returns {Promise<number>} Rijnummer van de nieuwe lead
 */
async function voegLeadToe(lead) {
  await initialiseerSheet();
  const sheets = await getSheetsClient();
  const spreadsheetId = getSpreadsheetId();
  const sheetNaam = getSheetNaam();

  const rij = leadNaarRij(lead);

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${sheetNaam}!A:T`,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [rij] },
  });

  // Geef het rijnummer terug (haal op via zoeken)
  return await _vindRij(sheets, spreadsheetId, sheetNaam, lead.email);
}

/**
 * Werkt een lead bij op basis van e-mailadres.
 * @param {string} email
 * @param {object} updates - Gedeeltelijke lead-data
 */
async function werkLeadBij(email, updates) {
  const sheets = await getSheetsClient();
  const spreadsheetId = getSpreadsheetId();
  const sheetNaam = getSheetNaam();

  const rijnummer = await _vindRij(sheets, spreadsheetId, sheetNaam, email);
  if (!rijnummer) return false;

  // Haal bestaande rij op
  const bestaand = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetNaam}!A${rijnummer}:T${rijnummer}`,
  });

  const huidigeRij = bestaand.data.values?.[0] || [];
  const nieuweRij = [...huidigeRij];

  // Pas kolomIndex aan op basis van veld
  const VELD_NAAR_KOLOM = {
    emailVerstuurdOp: 10,   // K (0-indexed)
    status: 11,              // L
    score: 12,               // M
    antwoordOp: 13,          // N
    antwoord: 14,            // O
    samenvatting: 15,        // P
    aanbeveling: 16,         // Q
    followUpOp: 17,          // R
    alertVerstuurd: 18,      // S
    notities: 19,            // T
  };

  for (const [veld, waarde] of Object.entries(updates)) {
    const kolomIdx = VELD_NAAR_KOLOM[veld];
    if (kolomIdx !== undefined) {
      nieuweRij[kolomIdx] = waarde != null ? String(waarde) : '';
    }
  }

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${sheetNaam}!A${rijnummer}:T${rijnummer}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [nieuweRij] },
  });

  // Kleurcode rij op basis van status
  if (updates.status) {
    await _kleurRijOpStatus(sheets, spreadsheetId, sheetNaam, rijnummer, updates.status);
  }

  return true;
}

/**
 * Haalt alle leads op uit het Google Sheet.
 */
async function haalAlleLeadsOp() {
  const sheets = await getSheetsClient();
  const spreadsheetId = getSpreadsheetId();
  const sheetNaam = getSheetNaam();

  const result = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetNaam}!A2:T`,
  });

  const rijen = result.data.values || [];
  return rijen.map(rijNaarLead);
}

/**
 * Geeft statistieken over alle leads.
 */
async function haalStatistikenOp() {
  const leads = await haalAlleLeadsOp();

  const stats = {
    totaal: leads.length,
    emailsVerstuurd: 0,
    antwoordenOntvangen: 0,
    geenInteresse: 0,
    lichteInteresse: 0,
    veelInteresse: 0,
    klaarKlant: 0,
    followUpsVerstuurd: 0,
    alertsVerstuurd: 0,
  };

  for (const lead of leads) {
    if (lead.emailVerstuurdOp) stats.emailsVerstuurd++;
    if (lead.antwoordOp) stats.antwoordenOntvangen++;
    if (lead.followUpOp) stats.followUpsVerstuurd++;
    if (lead.alertVerstuurd === 'Ja') stats.alertsVerstuurd++;

    switch (lead.status) {
      case 'geen_interesse': stats.geenInteresse++; break;
      case 'lichte_interesse': stats.lichteInteresse++; break;
      case 'veel_interesse': stats.veelInteresse++; break;
      case 'klaar_klant': stats.klaarKlant++; break;
    }
  }

  return stats;
}

// --- Hulpfuncties ---

function leadNaarRij(lead) {
  return [
    lead.apolloId || lead.email,
    lead.naam || '',
    lead.bedrijf || '',
    lead.email || '',
    lead.telefoon || '',
    lead.linkedin || '',
    lead.sector || '',
    lead.stad || '',
    lead.functie || '',
    lead.website || '',
    lead.emailVerstuurdOp || '',
    lead.status || 'nieuw',
    lead.score != null ? String(lead.score) : '',
    lead.antwoordOp || '',
    lead.antwoord || '',
    lead.samenvatting || '',
    lead.aanbeveling || '',
    lead.followUpOp || '',
    lead.alertVerstuurd || 'Nee',
    lead.notities || '',
  ];
}

function rijNaarLead(rij) {
  return {
    apolloId: rij[0] || null,
    naam: rij[1] || '',
    bedrijf: rij[2] || '',
    email: rij[3] || '',
    telefoon: rij[4] || '',
    linkedin: rij[5] || '',
    sector: rij[6] || '',
    stad: rij[7] || '',
    functie: rij[8] || '',
    website: rij[9] || '',
    emailVerstuurdOp: rij[10] || null,
    status: rij[11] || 'nieuw',
    score: rij[12] ? parseInt(rij[12], 10) : null,
    antwoordOp: rij[13] || null,
    antwoord: rij[14] || '',
    samenvatting: rij[15] || '',
    aanbeveling: rij[16] || '',
    followUpOp: rij[17] || null,
    alertVerstuurd: rij[18] || 'Nee',
    notities: rij[19] || '',
  };
}

async function _vindRij(sheets, spreadsheetId, sheetNaam, email) {
  const result = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetNaam}!D:D`, // E-mail kolom
  });

  const emails = result.data.values || [];
  for (let i = 1; i < emails.length; i++) {
    if (emails[i][0]?.toLowerCase() === email.toLowerCase()) {
      return i + 1; // 1-indexed, rij 1 = header
    }
  }
  return null;
}

async function _getSheetId(sheets, spreadsheetId, sheetNaam) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const sheet = meta.data.sheets.find(
    (s) => s.properties.title === sheetNaam
  );
  return sheet?.properties?.sheetId || 0;
}

async function _kleurRijOpStatus(sheets, spreadsheetId, sheetNaam, rijnummer, status) {
  const kleuren = {
    geen_interesse: { red: 0.98, green: 0.86, blue: 0.86 },   // rood
    lichte_interesse: { red: 1, green: 0.95, blue: 0.80 },      // geel
    veel_interesse: { red: 0.85, green: 0.96, blue: 0.86 },     // groen
    klaar_klant: { red: 0.75, green: 0.94, blue: 0.75 },        // donkergroen
    nieuw: { red: 1, green: 1, blue: 1 },                       // wit
  };

  const kleur = kleuren[status] || kleuren.nieuw;
  const sheetId = await _getSheetId(sheets, spreadsheetId, sheetNaam);

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: rijnummer - 1,
            endRowIndex: rijnummer,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: kleur,
            },
          },
          fields: 'userEnteredFormat.backgroundColor',
        },
      }],
    },
  });
}

module.exports = {
  initialiseerSheet,
  voegLeadToe,
  werkLeadBij,
  haalAlleLeadsOp,
  haalStatistikenOp,
};
