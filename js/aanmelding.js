(function(){
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var io=new IntersectionObserver(function(entries){
    entries.forEach(function(e){
      if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target);}
    });
  },{threshold:.12,rootMargin:'0px 0px -40px 0px'});
  document.querySelectorAll('.reveal').forEach(function(el){io.observe(el);});
})();

/* aanmeldformulier */
(function(){
  var form = document.getElementById('aanmeldformulier');
  if(!form) return;

  var knop    = document.getElementById('f-verstuur');
  var status  = document.getElementById('f-status');
  var bedankt = document.getElementById('f-bedankt');
  var geladenOp = Date.now();

  function toon(tekst, isFout){
    status.textContent = tekst;
    status.classList.toggle('is-fout', !!isFout);
  }

  // Zelfde regel als op de server (api/formulier.js), zonder regex en dus zonder backtracking:
  // geen spaties, precies één @, iets ervoor, en in het domein een punt met één teken ervoor en twee erna.
  function lijktOpEmail(waarde){
    if(/\s/.test(waarde)) return false;
    var at = waarde.indexOf('@');
    if(at < 1 || waarde.indexOf('@', at + 1) !== -1) return false;
    var domein = waarde.slice(at + 1);
    var punt = domein.indexOf('.', 1);
    return punt !== -1 && punt <= domein.length - 3;
  }

  form.addEventListener('submit', function(e){
    e.preventDefault();
    toon('');

    var velden = new FormData(form);
    var data = { t: geladenOp };
    velden.forEach(function(waarde, naam){ data[naam] = waarde; });

    // Eigen controle: de browsermelding is Engels en springt niet mee in de huisstijl.
    if(!data.naam_ouder || !data.naam_ouder.trim()){
      toon('Vul nog even je naam in.', true);
      document.getElementById('f-naam').focus();
      return;
    }
    if(!data.email || !lijktOpEmail(data.email.trim())){
      toon('Vul nog even een geldig e-mailadres in.', true);
      document.getElementById('f-email').focus();
      return;
    }
    if(!data.kinderen || !data.kinderen.trim()){
      toon('Vul nog even de naam en leeftijd van je kind in.', true);
      document.getElementById('f-kinderen').focus();
      return;
    }

    knop.disabled = true;
    knop.textContent = 'Bezig met versturen…';

    fetch('/api/formulier', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify(data)
    })
    .then(function(r){
      return r.json().catch(function(){ return {}; })
        .then(function(body){ return {ok: r.ok, body: body}; });
    })
    .then(function(res){
      if(res.ok && res.body.ok){
        // De ingevulde gegevens blijven staan tot het echt gelukt is.
        form.hidden = true;
        if(res.body.bericht){
          document.getElementById('f-bedankt-tekst').textContent = res.body.bericht;
        }
        bedankt.hidden = false;
        bedankt.scrollIntoView({behavior:'smooth', block:'center'});
        return;
      }
      toon(res.body.fout || 'Er ging iets mis bij het versturen. Mail ons gerust op katriensponyclub@gmail.com.', true);
      knop.disabled = false;
      knop.textContent = 'Verstuur';
    })
    .catch(function(){
      toon('We konden je aanmelding niet versturen. Kijk je verbinding na, of mail ons op katriensponyclub@gmail.com.', true);
      knop.disabled = false;
      knop.textContent = 'Verstuur';
    });
  });
})();
