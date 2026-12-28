(function(){
  'use strict';
  var GELADEN_OP = Date.now();

  // De token staat achter het hekje. Alles na een # verlaat de browser nooit,
  // dus hij komt niet in de serverlogs en niet in een Referer-header terecht.
  var token = (location.hash || '').replace(/^#/, '').trim();

  var el = function(id){ return document.getElementById(id); };
  var toon = function(id){ el(id).classList.remove('verborgen'); };
  var verberg = function(id){ el(id).classList.add('verborgen'); };

  function probleem(bericht){
    verberg('laden'); verberg('formulier');
    el('probleem-tekst').textContent = bericht;
    toon('probleem');
  }

  function radios(veld, waarden){
    var doos = document.querySelector('fieldset[data-veld="' + veld + '"] .opties');
    waarden.forEach(function(waarde){
      var l = document.createElement('label');
      l.className = 'optie';
      var i = document.createElement('input');
      i.type = 'radio'; i.name = veld; i.value = waarde;
      var s = document.createElement('span');
      s.textContent = waarde;
      l.appendChild(i); l.appendChild(s);
      doos.appendChild(l);
    });
  }

  ['ouder','whatsapp','sociaal','website','drukwerk'].forEach(function(v){
    radios(v, ['Ja','Nee']);
  });
  radios('herkenbaarheid', ['Ja','Nee','Alleen niet-herkenbaar']);

  el('gezondheid').addEventListener('change', function(){
    el('gezondheidsblok').classList.toggle('verborgen', !this.checked);
  });

  function post(body){
    return fetch('/api/toestemming', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function(r){
      return r.json().catch(function(){ return { ok:false, fout:'Onleesbaar antwoord van de server.' }; });
    });
  }

  if (!token) {
    probleem('De link is niet volledig. Kopieer hem in zijn geheel uit de mail, tot en met het stuk achter het hekje.');
    return;
  }

  // Niet elke deelnemer is een kind. Voor een volwassene die voor zichzelf
  // antwoordt, leest een formulier dat overal "je kind" zegt als een fout.
  // De uitnodiging bepaalt welke van de twee het is; leeg telt als ouder.
  function spreekAanAlsDeelnemer(){
    el('beeld-inleiding').textContent =
      'Tijdens de lessen en de kampjes worden soms foto\'s genomen. Hieronder bepaal je zelf waar die van jou mogen verschijnen. Je mag overal nee antwoorden, dat verandert niets aan je deelname.';
    el('legend-ouder').textContent = 'Rechtstreeks naar jou';
    el('legend-herkenbaar').textContent = 'Mag je herkenbaar in beeld?';
  }

  post({ actie: 'opvragen', token: token }).then(function(antwoord){
    if (!antwoord.ok) { probleem(antwoord.fout || 'Onbekende fout.'); return; }
    el('kindnaam').textContent = antwoord.kind;
    if (antwoord.aanspreekvorm === 'Deelnemer zelf') spreekAanAlsDeelnemer();
    document.title = 'Toestemmingen voor ' + antwoord.kind + ' — Katriens Pony Club';
    verberg('laden');
    toon('formulier');
  }).catch(function(){
    probleem('We konden de gegevens niet ophalen. Probeer het straks nog eens.');
  });

  function waardeVan(naam){
    var gekozen = document.querySelector('input[name="' + naam + '"]:checked');
    return gekozen ? gekozen.value : '';
  }
  function tekstVan(naam){
    var v = document.querySelector('[name="' + naam + '"]');
    return v ? v.value : '';
  }

  el('formulier').addEventListener('submit', function(e){
    e.preventDefault();
    var knop = el('verstuur');
    var fout = el('formfout');
    fout.classList.add('verborgen');

    if (!tekstVan('naam_ouder').trim()) {
      fout.textContent = 'Vul nog even je eigen naam in.';
      fout.classList.remove('verborgen'); return;
    }
    if (!el('privacy').checked) {
      fout.textContent = 'Bevestig nog even dat je de privacyverklaring gelezen hebt.';
      fout.classList.remove('verborgen'); return;
    }

    knop.disabled = true;
    knop.textContent = 'Bezig…';

    post({
      actie: 'indienen',
      token: token,
      t: GELADEN_OP,
      naam_ouder: tekstVan('naam_ouder'),
      ouder: waardeVan('ouder'),
      whatsapp: waardeVan('whatsapp'),
      sociaal: waardeVan('sociaal'),
      website: waardeVan('website'),
      drukwerk: waardeVan('drukwerk'),
      herkenbaarheid: waardeVan('herkenbaarheid'),
      toelichting: tekstVan('toelichting'),
      privacy: el('privacy').checked,
      gezondheid_toestemming: el('gezondheid').checked,
      allergie: tekstVan('allergie'),
      medicatie: tekstVan('medicatie'),
      zon: tekstVan('zon'),
      overig: tekstVan('overig')
    }).then(function(antwoord){
      if (!antwoord.ok) {
        fout.textContent = antwoord.fout || 'Onbekende fout.';
        fout.classList.remove('verborgen');
        knop.disabled = false; knop.textContent = 'Versturen';
        return;
      }
      el('klaar-tekst').textContent = antwoord.bericht;
      verberg('formulier');
      toon('klaar');
      window.scrollTo(0, 0);
    }).catch(function(){
      fout.textContent = 'Versturen lukte niet. Probeer het straks nog eens.';
      fout.classList.remove('verborgen');
      knop.disabled = false; knop.textContent = 'Versturen';
    });
  });
})();
