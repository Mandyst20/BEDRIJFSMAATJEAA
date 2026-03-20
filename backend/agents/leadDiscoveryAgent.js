'use strict';

const axios = require('axios');

/**
 * Lead Discovery Agent - vindt leads via Apollo.io API
 * afgestemd op het bedrijfsprofiel van de ondernemer.
 */

const APOLLO_API_BASE = 'https://api.apollo.io/api/v1';

/**
 * Zoekt potentiële leads op basis van het bedrijfsprofiel.
 * @param {object} profile - Doelgroep profiel
 * @param {string[]} profile.industries  - Bijv. ['retail', 'horeca']
 * @param {string[]} profile.jobTitles   - Bijv. ['eigenaar', 'directeur', 'CEO']
 * @param {string[]} profile.locations   - Bijv. ['Amsterdam', 'Rotterdam']
 * @param {number}   profile.maxLeads    - Max aantal leads (standaard 25)
 * @returns {Promise<object[]>} Lijst van leads
 */
async function findLeads(profile) {
  const apiKey = process.env.APOLLO_API_KEY;
  if (!apiKey) throw new Error('APOLLO_API_KEY ontbreekt in omgevingsvariabelen');

  const {
    industries = [],
    jobTitles = [],
    locations = [],
    maxLeads = 25,
  } = profile;

  const payload = {
    api_key: apiKey,
    page: 1,
    per_page: Math.min(maxLeads, 100),
    person_titles: jobTitles,
    person_locations: locations,
    organization_industry_tag_ids: [],
    q_organization_domains_fuzzy_match_or: industries,
    contact_email_status: ['verified', 'likely_to_engage'],
  };

  try {
    const response = await axios.post(
      `${APOLLO_API_BASE}/mixed_people/search`,
      payload,
      {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
        },
        timeout: 15000,
      }
    );

    const people = response.data?.people || [];
    return people.map(normalizeLead);
  } catch (err) {
    const msg = err.response?.data?.message || err.message;
    throw new Error(`Apollo.io fout: ${msg}`);
  }
}

/**
 * Maakt een uniforme lead-structuur van Apollo data.
 */
function normalizeLead(person) {
  return {
    apolloId: person.id || null,
    voornaam: person.first_name || '',
    achternaam: person.last_name || '',
    naam: `${person.first_name || ''} ${person.last_name || ''}`.trim(),
    email: person.email || null,
    telefoon: person.phone_numbers?.[0]?.raw_number || null,
    functie: person.title || '',
    bedrijf: person.organization?.name || '',
    sector: person.organization?.industry || '',
    stad: person.city || person.organization?.city || '',
    land: person.country || 'Nederland',
    linkedin: person.linkedin_url || null,
    website: person.organization?.website_url || null,
    medewerkers: person.organization?.employee_count || null,
    aangemaakt: new Date().toISOString(),
    status: 'nieuw',
    emailVerstuurd: false,
    emailVerstuurdOp: null,
    antwoord: null,
    antwoordOp: null,
    interesseScore: null,
    interesseLabel: null,
    followUpVerstuurd: false,
    followUpOp: null,
    notities: '',
  };
}

/**
 * Verrijkt een bestaande lead met extra Apollo-data via email.
 */
async function enrichLead(email) {
  const apiKey = process.env.APOLLO_API_KEY;
  if (!apiKey) throw new Error('APOLLO_API_KEY ontbreekt');

  try {
    const response = await axios.post(
      `${APOLLO_API_BASE}/people/match`,
      { api_key: apiKey, email },
      { headers: { 'Content-Type': 'application/json' }, timeout: 10000 }
    );
    const person = response.data?.person;
    return person ? normalizeLead(person) : null;
  } catch {
    return null;
  }
}

module.exports = { findLeads, enrichLead, normalizeLead };
