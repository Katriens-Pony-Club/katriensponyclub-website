// Browsertest van de site, met de echte security headers uit vercel.json.
//
// Wat het doet: start een kleine lokale webserver op deze map, die dezelfde
// headers meestuurt als Vercel (dus ook de Content-Security-Policy). Daarna
// opent een headless Chromium elke pagina, vult beide formulieren in met
// NEPGEGEVENS en verstuurt ze.
//
// Er gaat NIETS naar Notion of naar een mailbox: elke aanroep naar /api/
// wordt in de browser onderschept en krijgt een nepantwoord. De echte
// serverfuncties draaien hier zelfs niet. Elke aanvraag naar een ander domein
// dan de lokale server wordt afgebroken (Google Fonts krijgt een leeg
// stylesheet), en geldt als fout tenzij ze op de lijst hieronder staat.
//
// Faalt als er een scriptfout is, een melding in de console, een blokkade
// door de CSP, een onverwachte externe aanvraag, of als een formulier niet
// doet wat het moet doen.
//
// Draaien vanuit de map van de site:   node tools/browsertest.js
// Vereist Playwright met Chromium (in de PR-controle wordt dat geïnstalleerd).

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};

// Externe adressen die de pagina's mogen opvragen. Ze worden niet echt
// opgehaald: de test draait volledig offline.
const TOEGELATEN_EXTERN = ['fonts.googleapis.com', 'fonts.gstatic.com'];

function headersVoor(pad) {
  const uit = {};
  for (const regel of vercel.headers || []) {
    if (new RegExp(`^${regel.source}$`).test(pad)) {
      for (const h of regel.headers) uit[h.key] = h.value;
    }
  }
  return uit;
}

// Vaste lijst van wat de server mag uitleveren, één keer opgebouwd bij de
// start: het gevraagde pad wordt alleen opgezocht in deze lijst en nooit zelf
// tot een bestandspad gemaakt. Mappen die met een punt beginnen (.git, .github)
// en de serverfuncties in api/ staan er niet in.
function bestandenOpSite(map = ROOT, prefix = '') {
  const lijst = new Map();
  for (const item of fs.readdirSync(map, { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.name === 'node_modules' || (!prefix && item.name === 'api')) continue;
    const volledig = path.join(map, item.name);
    const url = `${prefix}/${item.name}`;
    if (item.isDirectory()) {
      for (const [k, v] of bestandenOpSite(volledig, url)) lijst.set(k, v);
    } else {
      lijst.set(url, volledig);
    }
  }
  return lijst;
}

function startServer() {
  const bestanden = bestandenOpSite();
  const server = http.createServer((req, res) => {
    const pad = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    for (const [k, v] of Object.entries(headersVoor(pad))) res.setHeader(k, v);
    const bestand = bestanden.get(pad === '/' ? '/index.html' : pad);
    if (!bestand) { res.statusCode = 404; res.end('niet gevonden'); return; }
    res.setHeader('Content-Type', TYPES[path.extname(bestand).toLowerCase()] || 'application/octet-stream');
    res.end(fs.readFileSync(bestand));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

let geslaagd = 0, gefaald = 0;
let laatstGeopend = null;
function meld(ok, naam, extra) {
  console.log(`${ok ? 'OK  ' : 'FOUT'}  ${naam}`);
  if (!ok && extra) console.log(`        ${extra}`);
  ok ? geslaagd++ : gefaald++;
}

// Opent een pagina met alle bewaking aan. `api` beslist wat elke /api/-aanroep
// terugkrijgt; elke onderschepte aanroep komt in `aanroepen`.
async function openPagina(context, basis, pad, api) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const problemen = [];
  const aanroepen = [];
  laatstGeopend = { page, problemen };

  page.on('pageerror', (e) => problemen.push(`scriptfout: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return;
    // Een foutstatus die de test zelf als nepantwoord op /api/ teruggeeft,
    // meldt Chromium ook in de console. Die is bedoeld, de rest niet.
    const bron = m.location().url || '';
    if (bron.startsWith(`${basis}/api/`) && m.text().startsWith('Failed to load resource')) return;
    problemen.push(`console ${m.type()}: ${m.text()}`);
  });
  // Vangt elke CSP-blokkade, ook die de console niet als fout meldt.
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__csp.push(`${e.violatedDirective} blokkeerde ${e.blockedURI || '(inline)'}`);
    });
  });

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === basis) {
      if (url.pathname.startsWith('/api/')) {
        const body = route.request().postDataJSON();
        aanroepen.push({ pad: url.pathname, body });
        const [status, antwoord] = api ? api(url.pathname, body) : [500, { ok: false }];
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(antwoord) });
      }
      if (url.pathname.startsWith('/_vercel/insights/')) {
        // Bestaat alleen op Vercel; hier een leeg script in de plaats.
        return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
      }
      return route.continue();
    }
    if (TOEGELATEN_EXTERN.includes(url.hostname)) {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    problemen.push(`onverwachte externe aanvraag: ${url.origin}${url.pathname}`);
    return route.abort();
  });

  const antwoord = await page.goto(basis + pad, { waitUntil: 'load' });
  return { page, problemen, aanroepen, antwoord };
}

async function controleerSchoon(p, naam) {
  const csp = await p.page.evaluate(() => window.__csp);
  meld(csp.length === 0, `${naam}: geen CSP-blokkades`, csp.join('\n        '));
  meld(p.problemen.length === 0, `${naam}: geen scriptfouten, consolemeldingen of externe aanvragen`,
    p.problemen.join('\n        '));
}

const OUDER = {
  naam_ouder: 'Testouder Nepnaam', email: 'test@example.com', telefoon: '0400 00 00 00',
  kinderen: 'Testkind, 7 jaar', ervaring: 'Nog nooit gereden.', bericht: 'Dit is een automatische test.',
};

async function testAanmelding(context, basis) {
  console.log('\n=== aanmeldformulier (index.html) ===');
  let antwoordApi = () => [200, { ok: true, bericht: 'Bedankt, nepbericht uit de test.' }];
  const p = await openPagina(context, basis, '/', () => antwoordApi());
  const { page } = p;

  const headers = p.antwoord.headers();
  meld(!!headers['content-security-policy'], 'pagina krijgt de CSP uit vercel.json mee');

  // Leeg versturen: eigen melding, en niets naar de server.
  await page.click('#f-verstuur');
  meld((await page.textContent('#f-status')).includes('naam'), 'leeg versturen geeft de melding over de naam');
  meld(p.aanroepen.length === 0, 'leeg versturen stuurt niets naar de server', `${p.aanroepen.length} aanroepen`);

  await page.fill('#f-naam', OUDER.naam_ouder);
  await page.fill('#f-email', 'geen adres');
  await page.click('#f-verstuur');
  meld((await page.textContent('#f-status')).includes('e-mailadres'), 'ongeldig e-mailadres wordt tegengehouden');
  meld(p.aanroepen.length === 0, 'ongeldig e-mailadres stuurt niets naar de server');

  await page.fill('#f-email', OUDER.email);
  await page.fill('#f-telefoon', OUDER.telefoon);
  await page.fill('#f-kinderen', OUDER.kinderen);
  await page.selectOption('#f-interesse', { index: 1 });
  await page.fill('#f-ervaring', OUDER.ervaring);
  await page.fill('#f-bericht', OUDER.bericht);

  // Eerst een mislukking van de server: de gegevens moeten blijven staan.
  antwoordApi = () => [500, { ok: false, fout: 'Nepfout uit de test.' }];
  await page.click('#f-verstuur');
  await page.waitForFunction(() => document.getElementById('f-status').textContent.includes('Nepfout'));
  meld(true, 'foutantwoord van de server wordt getoond');
  meld(await page.inputValue('#f-naam') === OUDER.naam_ouder, 'na een fout blijven de ingevulde gegevens staan');
  meld(await page.isEnabled('#f-verstuur'), 'na een fout kan je opnieuw versturen');

  antwoordApi = () => [200, { ok: true, bericht: 'Bedankt, nepbericht uit de test.' }];
  await page.click('#f-verstuur');
  await page.waitForSelector('#f-bedankt:not([hidden])');
  meld(await page.isHidden('#aanmeldformulier'), 'na succes verdwijnt het formulier');
  meld((await page.textContent('#f-bedankt-tekst')).includes('nepbericht'), 'bedankbericht van de server wordt getoond');

  const laatste = p.aanroepen[p.aanroepen.length - 1];
  meld(p.aanroepen.length === 2 && p.aanroepen.every((a) => a.pad === '/api/formulier'),
    'precies twee onderschepte aanroepen, beide naar /api/formulier', JSON.stringify(p.aanroepen.map((a) => a.pad)));
  const b = laatste.body;
  meld(b.formulier === 'aanmelding' && b.naam_ouder === OUDER.naam_ouder && b.email === OUDER.email
    && b.kinderen === OUDER.kinderen && b.bericht === OUDER.bericht,
    'de ingevulde velden zitten in de aanvraag', JSON.stringify(b));
  meld(b.website === '', 'honeypot-veld wordt leeg meegestuurd', JSON.stringify(b.website));
  meld(typeof b.t === 'number' && b.t <= Date.now(), 'laadtijd t wordt meegestuurd als getal', JSON.stringify(b.t));

  await controleerSchoon(p, 'index.html');
  await page.close();
}

async function testToestemming(context, basis) {
  console.log('\n=== toestemmingsformulier (toestemming.html) ===');

  // Zonder token: nette melding, en geen enkele aanroep.
  const zonder = await openPagina(context, basis, '/toestemming.html');
  await zonder.page.waitForSelector('#probleem:not(.verborgen)');
  meld(true, 'zonder token verschijnt de melding over een onvolledige link');
  meld(zonder.aanroepen.length === 0, 'zonder token gaat er niets naar de server');
  await controleerSchoon(zonder, 'toestemming.html zonder token');
  await zonder.page.close();

  // Ongeldige token: de foutmelding van de server komt op het scherm.
  const fout = await openPagina(context, basis, '/toestemming.html#nep-ongeldig',
    () => [200, { ok: false, fout: 'Deze link is verlopen (nepantwoord).' }]);
  await fout.page.waitForSelector('#probleem:not(.verborgen)');
  meld((await fout.page.textContent('#probleem-tekst')).includes('verlopen'), 'ongeldige token toont de melding van de server');
  await fout.page.close();

  // Geldige nep-token.
  const TOKEN = 'nep-token-uit-de-browsertest';
  const p = await openPagina(context, basis, `/toestemming.html#${TOKEN}`, (pad, body) => {
    if (body.actie === 'opvragen') return [200, { ok: true, kind: 'Testkind', aanspreekvorm: 'Ouder' }];
    if (body.actie === 'indienen') return [200, { ok: true, bericht: 'Bedankt, nepbevestiging uit de test.' }];
    return [400, { ok: false, fout: 'onbekende actie' }];
  });
  const { page } = p;
  await page.waitForSelector('#formulier:not(.verborgen)');
  meld(await page.textContent('#kindnaam') === 'Testkind', 'naam uit het nepantwoord staat in de titel');
  meld(await page.locator('input[type=radio]').count() === 13, 'alle keuzerondjes zijn opgebouwd (5 x 2 + 3)');

  await page.click('#verstuur');
  meld(!(await page.isHidden('#formfout')) && (await page.textContent('#formfout')).includes('naam'),
    'versturen zonder naam wordt tegengehouden');

  for (const veld of ['ouder', 'whatsapp', 'sociaal', 'website', 'drukwerk']) {
    await page.click(`fieldset[data-veld="${veld}"] .optie:has(input[value="Ja"]) span`);
  }
  await page.click('fieldset[data-veld="herkenbaarheid"] .optie:has(input[value="Alleen niet-herkenbaar"]) span');
  await page.fill('textarea[name=toelichting]', 'Nep-toelichting uit de test.');

  meld(await page.isHidden('#gezondheidsblok'), 'gezondheidsblok is verborgen zonder vinkje');
  await page.check('#gezondheid');
  meld(await page.isVisible('#gezondheidsblok'), 'gezondheidsblok verschijnt na het vinkje');
  await page.fill('textarea[name=allergie]', 'Nep-allergie');

  await page.fill('input[name=naam_ouder]', OUDER.naam_ouder);
  await page.click('#verstuur');
  meld((await page.textContent('#formfout')).includes('privacy'), 'versturen zonder privacyvinkje wordt tegengehouden');
  meld(p.aanroepen.filter((a) => a.body.actie === 'indienen').length === 0, 'tot dan is er niets ingediend');

  await page.check('#privacy');
  await page.click('#verstuur');
  await page.waitForSelector('#klaar:not(.verborgen)');
  meld((await page.textContent('#klaar-tekst')).includes('nepbevestiging'), 'bevestiging van de server wordt getoond');

  const ingediend = p.aanroepen.filter((a) => a.body.actie === 'indienen');
  meld(ingediend.length === 1 && p.aanroepen.every((a) => a.pad === '/api/toestemming'),
    'precies één indiening, en alles ging naar /api/toestemming');
  const b = ingediend[0] ? ingediend[0].body : {};
  meld(b.token === TOKEN, 'de token uit de link (achter het hekje) wordt meegestuurd');
  meld(b.ouder === 'Ja' && b.drukwerk === 'Ja' && b.herkenbaarheid === 'Alleen niet-herkenbaar'
    && b.privacy === true && b.gezondheid_toestemming === true && b.allergie === 'Nep-allergie'
    && b.naam_ouder === OUDER.naam_ouder && typeof b.t === 'number',
    'de gekozen antwoorden zitten in de aanvraag', JSON.stringify(b));

  await controleerSchoon(p, 'toestemming.html');
  await page.close();
}

async function testPrivacy(context, basis) {
  console.log('\n=== privacy.html ===');
  const p = await openPagina(context, basis, '/privacy.html');
  meld(p.antwoord.status() === 200, 'privacy.html laadt');
  await controleerSchoon(p, 'privacy.html');
  await p.page.close();
}

(async () => {
  const server = await startServer();
  const basis = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ locale: 'nl-BE', serviceWorkers: 'block' });
    for (const [naam, test] of [['aanmeldformulier', testAanmelding],
      ['toestemmingsformulier', testToestemming], ['privacy.html', testPrivacy]]) {
      try {
        await test(context, basis);
      } catch (fout) {
        // Loopt een stap vast, toon dan wat de pagina op dat moment meldde:
        // meestal is dat de echte oorzaak (bv. een script dat de CSP tegenhield).
        const csp = await laatstGeopend.page.evaluate(() => window.__csp).catch(() => []);
        meld(false, `${naam}: test liep vast`,
          [fout.message.split('\n')[0], ...csp, ...laatstGeopend.problemen].join('\n        '));
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n===== ${geslaagd} geslaagd, ${gefaald} gefaald =====`);
  process.exitCode = gefaald ? 1 : 0;
})().catch((fout) => {
  console.error('De browsertest liep vast:', fout.message);
  process.exitCode = 1;
});
