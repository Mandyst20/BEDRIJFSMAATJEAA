'use strict';

const Anthropic = require('@anthropic-ai/sdk');

/**
 * Response Analysis Agent - analyseert antwoorden van leads
 * met Claude AI en bepaalt het interesseniveau.
 *
 * Categorieën:
 *  - 'geen_interesse'   → Definitief afgewezen, stop contact
 *  - 'lichte_interesse' → Nieuwsgierig maar nog niet overtuigd
 *  - 'veel_interesse'   → Duidelijk geïnteresseerd, stuur follow-up
 *  - 'klaar_klant'      → Wil meteen klant worden, alert ondernemer
 */

let _client = null;

function getClient() {
  if (_client) return _client;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY ontbreekt in .env');
  _client = new Anthropic({ apiKey });
  return _client;
}

/**
 * Analyseert een antwoord van een lead en geeft een interessescore.
 *
 * @param {object} lead         - De lead data
 * @param {string} antwoordTekst - De tekst van het antwoord
 * @param {object} [context]    - Extra context (aanbod, bedrijfsnaam)
 * @returns {Promise<object>}   - { categorie, label, score, samenvatting, aanbeveling }
 */
async function analyseerAntwoord(lead, antwoordTekst, context = {}) {
  const client = getClient();

  const bedrijfsnaam = context.bedrijfsnaam || process.env.ONDERNEMER_BEDRIJF || 'ons bedrijf';
  const aanbod = context.aanbod || process.env.OUTREACH_AANBOD || 'onze dienst';

  const prompt = `Je bent een sales-expert voor ${bedrijfsnaam}.

Analyseer het volgende antwoord van een potentiële klant op een cold outreach e-mail over ${aanbod}.

Lead informatie:
- Naam: ${lead.naam}
- Bedrijf: ${lead.bedrijf}
- Sector: ${lead.sector}

Antwoord van de lead:
"""
${antwoordTekst}
"""

Geef je analyse UITSLUITEND als geldig JSON terug in dit exacte formaat (geen uitleg eromheen):
{
  "categorie": "<een van: geen_interesse | lichte_interesse | veel_interesse | klaar_klant>",
  "label": "<Nederlandse korte omschrijving>",
  "score": <getal 0-100>,
  "samenvatting": "<1-2 zinnen over wat de lead zegt>",
  "aanbeveling": "<concrete volgende stap voor de verkoper>",
  "toon": "<positief | neutraal | negatief | vijandig>"
}

Regels voor categorisering:
- geen_interesse: afwijzing, te druk, geen budget, "schrijf me uit", "niet geïnteresseerd"
- lichte_interesse: vraagt meer info, beetje nieuwsgierig maar geen commitment
- veel_interesse: enthousiast, wil meer weten, vraagt naar prijs/demo/afspraak
- klaar_klant: wil direct starten, vraagt contract/factuur/aanmelden, "doe mee", "waar tekenen"`;

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 1024,
    thinking: { type: 'adaptive' },
    messages: [{ role: 'user', content: prompt }],
  });

  const tekstBlok = response.content.find((b) => b.type === 'text');
  if (!tekstBlok) throw new Error('Geen tekst in Claude response');

  const jsonMatch = tekstBlok.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Geen geldige JSON gevonden in Claude response');

  const analyse = JSON.parse(jsonMatch[0]);

  return {
    categorie: analyse.categorie || 'lichte_interesse',
    label: analyse.label || '',
    score: typeof analyse.score === 'number' ? analyse.score : 50,
    samenvatting: analyse.samenvatting || '',
    aanbeveling: analyse.aanbeveling || '',
    toon: analyse.toon || 'neutraal',
    geanalyseerd: new Date().toISOString(),
  };
}

/**
 * Genereert een gepersonaliseerde cold e-mail voor een lead.
 *
 * @param {object} lead       - De lead data
 * @param {object} context    - { bedrijfsnaam, aanbod, propositie }
 * @returns {Promise<object>} - { onderwerp, html, tekst }
 */
async function genereerColdEmail(lead, context = {}) {
  const client = getClient();

  const mijnBedrijf = context.bedrijfsnaam || process.env.ONDERNEMER_BEDRIJF || 'ons bedrijf';
  const aanbod = context.aanbod || process.env.OUTREACH_AANBOD || 'onze oplossing';
  const propositie = context.propositie || process.env.OUTREACH_PROPOSITIE || 'wij helpen ondernemers groeien';
  const afzenderNaam = process.env.ONDERNEMER_NAAM || 'Het team';

  const prompt = `Je bent een ervaren sales copywriter voor ${mijnBedrijf}.

Schrijf een professionele, persoonlijke cold outreach e-mail voor:

Lead:
- Naam: ${lead.naam} (gebruik de voornaam)
- Functie: ${lead.functie}
- Bedrijf: ${lead.bedrijf}
- Sector: ${lead.sector}
- Stad: ${lead.stad}

Ons aanbod: ${aanbod}
Onze propositie: ${propositie}

Eisen:
- Max 150 woorden in de e-mailtekst
- Persoonlijk en specifiek (gebruik naam, bedrijf of sector)
- Geen spam-achtige taal
- Duidelijke call-to-action (bijv. "Heb je 15 minuten voor een kort gesprek?")
- Informele maar professionele toon
- Sluit af met de naam van de afzender: ${afzenderNaam}

Geef UITSLUITEND geldige JSON terug:
{
  "onderwerp": "<e-mail onderwerpregel, max 60 tekens>",
  "tekst": "<plain text versie van de e-mail>"
}`;

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  });

  const tekstBlok = response.content.find((b) => b.type === 'text');
  if (!tekstBlok) throw new Error('Geen tekst in Claude response voor email generatie');

  const jsonMatch = tekstBlok.text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Geen geldige JSON in Claude email response');

  const emailData = JSON.parse(jsonMatch[0]);

  return {
    onderwerp: emailData.onderwerp || `${mijnBedrijf} - even kennismaken`,
    tekst: emailData.tekst || '',
    html: teksTnaarHtml(emailData.tekst || '', lead.naam, afzenderNaam),
  };
}

/**
 * Genereert een follow-up e-mail voor een geïnteresseerde lead.
 */
async function genereerFollowUp(lead, antwoord, analyse, context = {}) {
  const client = getClient();

  const mijnBedrijf = context.bedrijfsnaam || process.env.ONDERNEMER_BEDRIJF || 'ons bedrijf';
  const aanbod = context.aanbod || process.env.OUTREACH_AANBOD || 'onze oplossing';
  const afzenderNaam = process.env.ONDERNEMER_NAAM || 'Het team';

  const prompt = `Schrijf een follow-up e-mail voor een geïnteresseerde lead.

Bedrijf: ${mijnBedrijf}
Aanbod: ${aanbod}

Lead: ${lead.naam} van ${lead.bedrijf}
Hun antwoord: "${antwoord}"
Analyse: ${analyse.samenvatting}
Aanbeveling: ${analyse.aanbeveling}

Schrijf een warme, persoonlijke follow-up die:
- Reageert op hun specifieke antwoord
- De volgende stap concreet maakt (demo, kennismaking, offerte)
- Max 120 woorden
- Afzender: ${afzenderNaam}

Geef UITSLUITEND geldige JSON terug:
{
  "onderwerp": "<onderwerpregel>",
  "tekst": "<plain text e-mail>"
}`;

  const response = await client.messages.create({
    model: 'claude-opus-4-6',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  });

  const tekstBlok = response.content.find((b) => b.type === 'text');
  const jsonMatch = tekstBlok?.text?.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Geen geldige JSON in follow-up response');

  const emailData = JSON.parse(jsonMatch[0]);

  return {
    onderwerp: emailData.onderwerp || `Re: ${lead.naam} - vervolgstap`,
    tekst: emailData.tekst || '',
    html: teksTnaarHtml(emailData.tekst || '', lead.naam, afzenderNaam),
  };
}

/**
 * Converteert plain text naar nette HTML e-mail.
 */
function teksTnaarHtml(tekst, naam, afzenderNaam) {
  const regels = tekst
    .split('\n')
    .map((r) => r.trim())
    .filter((r) => r.length > 0)
    .map((r) => `<p style="margin: 0 0 12px; line-height: 1.6; color: #374151;">${r}</p>`)
    .join('');

  return `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background: #ffffff;">
      ${regels}
      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
      <p style="font-size: 12px; color: #9ca3af; margin: 0;">
        ${afzenderNaam}<br>
        Je kunt deze e-mail negeren als je geen interesse hebt.
      </p>
    </div>
  `;
}

module.exports = {
  analyseerAntwoord,
  genereerColdEmail,
  genereerFollowUp,
};
