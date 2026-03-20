'use strict';

const cron = require('node-cron');
const leadDiscovery = require('./leadDiscoveryAgent');
const emailAgent = require('./emailAgent');
const replyMonitor = require('./replyMonitorAgent');
const responseAnalysis = require('./responseAnalysisAgent');
const spreadsheet = require('./spreadsheetAgent');
const leadStore = require('../data/leadStore');

/**
 * Outreach Agent - Hoofdorchestratie
 *
 * Stroom:
 * 1. Zoek leads (Apollo.io)
 * 2. Genereer gepersonaliseerde cold e-mails (Claude)
 * 3. Verstuur e-mails (SMTP)
 * 4. Monitor inbox voor antwoorden (IMAP, elke 30 min)
 * 5. Analyseer antwoorden (Claude)
 * 6. Update Google Sheets
 * 7a. Stuur follow-up bij veel_interesse
 * 7b. Alert ondernemer bij klaar_klant
 */

let _actief = false;
let _cronJobs = [];

/**
 * Start de outreach campagne.
 * @param {object} config - Campagne configuratie
 */
async function startCampagne(config) {
  const {
    doelgroep,
    context,
    maxLeadsPerRun = 10,
    droogRun = false, // true = geen e-mails versturen
  } = config;

  console.log('[OutreachAgent] 🚀 Campagne gestart');

  // Stap 1: Zoek leads
  console.log('[OutreachAgent] 🔍 Leads zoeken via Apollo.io...');
  const gevondenLeads = await leadDiscovery.findLeads({
    ...doelgroep,
    maxLeads: maxLeadsPerRun,
  });

  console.log(`[OutreachAgent] ✅ ${gevondenLeads.length} leads gevonden`);

  // Filter leads zonder e-mailadres
  const geldigeLeads = gevondenLeads.filter((l) => l.email);
  const bekendEmails = new Set(leadStore.haalAlleEmails());

  let nieuw = 0;
  let overgeslagen = 0;

  for (const lead of geldigeLeads) {
    const emailLower = lead.email.toLowerCase();

    // Sla over als lead al bekend is
    if (bekendEmails.has(emailLower)) {
      overgeslagen++;
      continue;
    }

    try {
      // Stap 2: Genereer gepersonaliseerde cold e-mail
      const emailInhoud = await responseAnalysis.genereerColdEmail(lead, context);

      if (!droogRun) {
        // Stap 3: Verstuur e-mail
        await emailAgent.stuurColdEmail(lead, emailInhoud);
      }

      // Stap 4: Sla lead op (lokaal + Google Sheets)
      const leadData = {
        ...lead,
        emailVerstuurdOp: droogRun ? null : new Date().toISOString(),
        status: 'verstuurd',
        emailOnderwerp: emailInhoud.onderwerp,
      };

      leadStore.voegLeadToe(leadData);
      bekendEmails.add(emailLower);

      if (!droogRun) {
        await spreadsheet.voegLeadToe(leadData).catch((e) =>
          console.error('[OutreachAgent] Google Sheets fout:', e.message)
        );
      }

      nieuw++;
      console.log(
        `[OutreachAgent] 📧 ${droogRun ? '[DROOG] ' : ''}E-mail ${droogRun ? 'gesimuleerd' : 'verstuurd'} naar ${lead.naam} (${lead.email})`
      );

      // Wacht even tussen e-mails (anti-spam)
      if (!droogRun) {
        await wacht(2000 + Math.random() * 2000);
      }
    } catch (err) {
      console.error(`[OutreachAgent] ❌ Fout voor ${lead.email}:`, err.message);
    }
  }

  console.log(
    `[OutreachAgent] ✅ Campagne klaar: ${nieuw} nieuw, ${overgeslagen} overgeslagen`
  );

  return { nieuw, overgeslagen, totaalGevonden: gevondenLeads.length };
}

/**
 * Controleert inbox voor antwoorden en verwerkt ze.
 * @param {object} [context] - Extra context voor antwoordverwerking
 */
async function verwerkAntwoorden(context = {}) {
  console.log('[OutreachAgent] 📬 Inbox controleren op antwoorden...');

  const bekendEmails = new Set(leadStore.haalAlleEmails());

  if (bekendEmails.size === 0) {
    console.log('[OutreachAgent] Geen leads in systeem, sla over');
    return { verwerkt: 0 };
  }

  let antwoorden;
  try {
    const sindsWhen = leadStore.haalLaatsteCheckDatum();
    antwoorden = await replyMonitor.haalAntwoordenOp(bekendEmails, sindsWhen);
  } catch (err) {
    console.error('[OutreachAgent] IMAP fout:', err.message);
    return { verwerkt: 0, fout: err.message };
  }

  leadStore.slaLaatsteCheckDatumOp(new Date());

  console.log(`[OutreachAgent] 📩 ${antwoorden.length} antwoord(en) gevonden`);

  let verwerkt = 0;

  for (const antwoord of antwoorden) {
    const lead = leadStore.haalLeadOpEmail(antwoord.van);
    if (!lead) continue;

    try {
      // Analyseer het antwoord met Claude
      const analyse = await responseAnalysis.analyseerAntwoord(
        lead,
        antwoord.tekst,
        context
      );

      console.log(
        `[OutreachAgent] 🤖 ${lead.naam}: ${analyse.label} (score: ${analyse.score})`
      );

      // Werk lead bij (lokaal)
      const updates = {
        antwoord: antwoord.tekst,
        antwoordOp: new Date(antwoord.datum).toISOString(),
        status: analyse.categorie,
        score: analyse.score,
        samenvatting: analyse.samenvatting,
        aanbeveling: analyse.aanbeveling,
        interesseLabel: analyse.label,
      };
      leadStore.werkLeadBij(antwoord.van, updates);

      // Update Google Sheets
      await spreadsheet.werkLeadBij(antwoord.van, updates).catch((e) =>
        console.error('[OutreachAgent] Sheets bijwerken fout:', e.message)
      );

      // Actie op basis van categorie
      await verwerkCategorie(lead, antwoord.tekst, analyse, context);

      verwerkt++;
    } catch (err) {
      console.error(`[OutreachAgent] ❌ Analysefout voor ${antwoord.van}:`, err.message);
    }
  }

  return { verwerkt, totaal: antwoorden.length };
}

/**
 * Voert de juiste actie uit op basis van interessecategorie.
 */
async function verwerkCategorie(lead, antwoordTekst, analyse, context) {
  switch (analyse.categorie) {
    case 'geen_interesse':
      console.log(`[OutreachAgent] ⛔ ${lead.naam}: geen interesse, geen verdere actie`);
      break;

    case 'lichte_interesse':
      console.log(`[OutreachAgent] 🟡 ${lead.naam}: lichte interesse, geen follow-up`);
      break;

    case 'veel_interesse': {
      console.log(`[OutreachAgent] 🟢 ${lead.naam}: veel interesse, follow-up versturen`);
      try {
        const followUp = await responseAnalysis.genereerFollowUp(
          lead, antwoordTekst, analyse, context
        );
        await emailAgent.stuurFollowUp(lead, followUp);

        const followUpTijd = new Date().toISOString();
        leadStore.werkLeadBij(lead.email, { followUpOp: followUpTijd });
        await spreadsheet.werkLeadBij(lead.email, { followUpOp: followUpTijd }).catch(() => {});

        console.log(`[OutreachAgent] ✉️ Follow-up verstuurd naar ${lead.naam}`);
      } catch (err) {
        console.error(`[OutreachAgent] Follow-up fout:`, err.message);
      }
      break;
    }

    case 'klaar_klant': {
      console.log(`[OutreachAgent] 🎯 ${lead.naam}: wil klant worden! Alert verstuurd`);
      try {
        await emailAgent.stuurOndernemerAlert(lead, antwoordTekst);

        const alertTijd = new Date().toISOString();
        leadStore.werkLeadBij(lead.email, { alertVerstuurd: 'Ja', alertOp: alertTijd });
        await spreadsheet.werkLeadBij(lead.email, { alertVerstuurd: 'Ja' }).catch(() => {});

        console.log(`[OutreachAgent] 🔔 Alert naar ondernemer verstuurd voor ${lead.naam}`);
      } catch (err) {
        console.error(`[OutreachAgent] Alert fout:`, err.message);
      }
      break;
    }
  }
}

/**
 * Start automatische polling via cron jobs.
 * @param {object} config - { context, replyCheckIntervalMinuten (standaard 30) }
 */
function startAutomatisch(config = {}) {
  if (_actief) {
    console.warn('[OutreachAgent] Al actief, gebruik stopAutomatisch() eerst');
    return;
  }

  const intervalMin = config.replyCheckIntervalMinuten || 30;
  const context = config.context || {};

  console.log(`[OutreachAgent] ⏰ Automatisch starten (elke ${intervalMin} min antwoorden checken)`);

  // Check antwoorden elke X minuten
  const cronExpr = `*/${intervalMin} * * * *`;
  const job = cron.schedule(cronExpr, async () => {
    try {
      await verwerkAntwoorden(context);
    } catch (err) {
      console.error('[OutreachAgent] Cron fout:', err.message);
    }
  });

  _cronJobs.push(job);
  _actief = true;

  return job;
}

/**
 * Stopt alle automatische cron jobs.
 */
function stopAutomatisch() {
  for (const job of _cronJobs) {
    job.destroy();
  }
  _cronJobs = [];
  _actief = false;
  console.log('[OutreachAgent] ⏹️ Automatisch stoppen');
}

function isActief() {
  return _actief;
}

function wacht(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  startCampagne,
  verwerkAntwoorden,
  startAutomatisch,
  stopAutomatisch,
  isActief,
};
