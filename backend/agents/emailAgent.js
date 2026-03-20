'use strict';

const nodemailer = require('nodemailer');

/**
 * Email Agent - verstuurt e-mails via SMTP (Nodemailer).
 * Gebruikt voor: cold outreach, follow-ups en ondernemer-alerts.
 */

let _transporter = null;

function getTransporter() {
  if (_transporter) return _transporter;

  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT || '587', 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    throw new Error('SMTP_HOST, SMTP_USER en SMTP_PASS zijn verplicht in .env');
  }

  _transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    tls: { rejectUnauthorized: false },
  });

  return _transporter;
}

/**
 * Verstuurt een e-mail.
 * @param {object} opties
 * @param {string} opties.aan      - Ontvanger e-mailadres
 * @param {string} opties.naam     - Naam ontvanger (voor header)
 * @param {string} opties.onderwerp
 * @param {string} opties.html     - HTML inhoud
 * @param {string} [opties.tekst]  - Plaintext fallback
 * @returns {Promise<object>} Nodemailer info object
 */
async function stuurEmail({ aan, naam, onderwerp, html, tekst }) {
  const transporter = getTransporter();
  const van = process.env.SMTP_USER;
  const vanNaam = process.env.OUTREACH_NAAM || 'Bedrijfsmaatje';

  const info = await transporter.sendMail({
    from: `"${vanNaam}" <${van}>`,
    to: naam ? `"${naam}" <${aan}>` : aan,
    subject: onderwerp,
    html,
    text: tekst || htmlNaarTekst(html),
  });

  return info;
}

/**
 * Verstuurt een cold outreach e-mail naar een lead.
 */
async function stuurColdEmail(lead, emailInhoud) {
  return stuurEmail({
    aan: lead.email,
    naam: lead.naam,
    onderwerp: emailInhoud.onderwerp,
    html: emailInhoud.html,
    tekst: emailInhoud.tekst,
  });
}

/**
 * Verstuurt een follow-up e-mail naar een geïnteresseerde lead.
 */
async function stuurFollowUp(lead, emailInhoud) {
  return stuurEmail({
    aan: lead.email,
    naam: lead.naam,
    onderwerp: emailInhoud.onderwerp,
    html: emailInhoud.html,
    tekst: emailInhoud.tekst,
  });
}

/**
 * Stuurt een alert e-mail naar de ondernemer wanneer
 * iemand klaar is om klant te worden.
 */
async function stuurOndernemerAlert(lead, antwoord) {
  const ondernemerEmail = process.env.ONDERNEMER_EMAIL;
  if (!ondernemerEmail) {
    throw new Error('ONDERNEMER_EMAIL ontbreekt in .env');
  }

  const onderwerp = `🎯 Nieuwe potentiële klant: ${lead.naam} (${lead.bedrijf})`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: #2563eb; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0;">🎯 Iemand wil klant worden!</h2>
      </div>
      <div style="background: #f9fafb; padding: 24px; border: 1px solid #e5e7eb; border-radius: 0 0 8px 8px;">
        <h3 style="color: #1f2937;">Contactgegevens:</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr><td style="padding: 8px; color: #6b7280; width: 140px;">Naam:</td><td style="padding: 8px; font-weight: 600;">${lead.naam}</td></tr>
          <tr><td style="padding: 8px; color: #6b7280;">Bedrijf:</td><td style="padding: 8px;">${lead.bedrijf}</td></tr>
          <tr><td style="padding: 8px; color: #6b7280;">E-mail:</td><td style="padding: 8px;"><a href="mailto:${lead.email}">${lead.email}</a></td></tr>
          ${lead.telefoon ? `<tr><td style="padding: 8px; color: #6b7280;">Telefoon:</td><td style="padding: 8px;">${lead.telefoon}</td></tr>` : ''}
          ${lead.linkedin ? `<tr><td style="padding: 8px; color: #6b7280;">LinkedIn:</td><td style="padding: 8px;"><a href="${lead.linkedin}">Profiel bekijken</a></td></tr>` : ''}
          <tr><td style="padding: 8px; color: #6b7280;">Sector:</td><td style="padding: 8px;">${lead.sector}</td></tr>
          <tr><td style="padding: 8px; color: #6b7280;">Stad:</td><td style="padding: 8px;">${lead.stad}</td></tr>
        </table>

        <h3 style="color: #1f2937; margin-top: 24px;">Hun antwoord:</h3>
        <div style="background: white; border-left: 4px solid #2563eb; padding: 16px; border-radius: 4px; font-style: italic; color: #374151;">
          "${antwoord}"
        </div>

        <div style="margin-top: 24px; padding: 16px; background: #ecfdf5; border-radius: 8px; border: 1px solid #6ee7b7;">
          <p style="margin: 0; color: #065f46; font-weight: 600;">✅ Aanbevolen actie: Neem binnen 24 uur contact op!</p>
          <p style="margin: 8px 0 0; color: #065f46; font-size: 14px;">
            <a href="mailto:${lead.email}" style="color: #059669;">Stuur direct een e-mail →</a>
          </p>
        </div>
      </div>
      <p style="text-align: center; color: #9ca3af; font-size: 12px; margin-top: 16px;">
        Bedrijfsmaatje Outreach Agent · Automatisch gegenereerd
      </p>
    </div>
  `;

  return stuurEmail({
    aan: ondernemerEmail,
    naam: process.env.ONDERNEMER_NAAM || 'Ondernemer',
    onderwerp,
    html,
  });
}

/**
 * Simpele HTML-naar-tekst conversie als plaintext fallback.
 */
function htmlNaarTekst(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Test de SMTP verbinding.
 */
async function testVerbinding() {
  const transporter = getTransporter();
  await transporter.verify();
  return true;
}

module.exports = {
  stuurEmail,
  stuurColdEmail,
  stuurFollowUp,
  stuurOndernemerAlert,
  testVerbinding,
};
