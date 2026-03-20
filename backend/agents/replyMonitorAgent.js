'use strict';

const { ImapFlow } = require('imapflow');

/**
 * Reply Monitor Agent - bewaakt de inbox via IMAP
 * en haalt antwoorden op van leads.
 *
 * Werkt door elke X minuten de inbox te pollen
 * en nieuwe berichten te matchen aan bekende lead-emails.
 */

/**
 * Bouwt een IMAP client aan.
 */
function maakImapClient() {
  const host = process.env.IMAP_HOST;
  const port = parseInt(process.env.IMAP_PORT || '993', 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    throw new Error('IMAP_HOST, SMTP_USER en SMTP_PASS zijn verplicht voor reply monitoring');
  }

  return new ImapFlow({
    host,
    port,
    secure: port === 993,
    auth: { user, pass },
    logger: false,
    tls: { rejectUnauthorized: false },
  });
}

/**
 * Haalt alle ongelezen e-mails op uit de inbox
 * die van bekende lead-emailadressen komen.
 *
 * @param {Set<string>} leadEmails - Set van bekende lead e-mailadressen
 * @param {Date} [sindsWhen]      - Alleen e-mails na deze datum
 * @returns {Promise<object[]>}   - Lijst van { van, onderwerp, tekst, datum }
 */
async function haalAntwoordenOp(leadEmails, sindsWhen) {
  const client = maakImapClient();
  const antwoorden = [];

  try {
    await client.connect();
    await client.mailboxOpen('INBOX');

    const sindsStr = sindsWhen
      ? sindsWhen.toISOString().split('T')[0]
      : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    // Zoek alle e-mails na sindsWhen
    const berichten = await client.search({
      since: new Date(sindsStr),
      unseen: true,
    });

    for (const uid of berichten) {
      const bericht = await client.fetchOne(uid, {
        envelope: true,
        bodyStructure: true,
        bodyParts: ['text', 'html'],
      });

      if (!bericht) continue;

      const vanEmail = bericht.envelope?.from?.[0]?.address?.toLowerCase();
      if (!vanEmail) continue;

      // Match alleen als het van een bekende lead komt
      if (!leadEmails.has(vanEmail)) continue;

      const tekst = _extraheerTekst(bericht);

      antwoorden.push({
        uid,
        van: vanEmail,
        vanNaam: bericht.envelope?.from?.[0]?.name || '',
        onderwerp: bericht.envelope?.subject || '',
        tekst: tekst.slice(0, 2000), // Max 2000 tekens voor analyse
        datum: bericht.envelope?.date || new Date(),
      });

      // Markeer als gelezen
      await client.messageFlagsAdd({ uid }, ['\\Seen']);
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return antwoorden;
}

/**
 * Haalt alle e-mails op (ook van onbekende afzenders) - voor debugging.
 */
async function haalAlleOngelezeneOp(maxAantal = 50) {
  const client = maakImapClient();
  const berichten = [];

  try {
    await client.connect();
    await client.mailboxOpen('INBOX');

    const uids = await client.search({ unseen: true });
    const recent = uids.slice(-maxAantal);

    for (const uid of recent) {
      const bericht = await client.fetchOne(uid, {
        envelope: true,
        bodyStructure: true,
        bodyParts: ['text'],
      });
      if (!bericht) continue;

      berichten.push({
        uid,
        van: bericht.envelope?.from?.[0]?.address || '',
        onderwerp: bericht.envelope?.subject || '',
        tekst: _extraheerTekst(bericht).slice(0, 500),
        datum: bericht.envelope?.date || new Date(),
      });
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return berichten;
}

/**
 * Test de IMAP verbinding.
 */
async function testVerbinding() {
  const client = maakImapClient();
  try {
    await client.connect();
    await client.mailboxOpen('INBOX');
    return { succes: true };
  } finally {
    await client.logout().catch(() => {});
  }
}

/**
 * Extraheert leesbare tekst uit een IMAP bericht.
 */
function _extraheerTekst(bericht) {
  // Probeer plain text eerst, dan HTML
  const body = bericht.bodyParts?.get('text') || bericht.bodyParts?.get('html') || '';
  const tekst = Buffer.isBuffer(body) ? body.toString('utf-8') : String(body);

  // Strip HTML tags als het HTML is
  return tekst
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s{3,}/g, '\n')
    .trim();
}

module.exports = {
  haalAntwoordenOp,
  haalAlleOngelezeneOp,
  testVerbinding,
};
