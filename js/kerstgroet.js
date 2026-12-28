/* Kerstgroet: weg vanaf donderdag 7 januari 2027, 00:00 Belgische tijd (CET, +01:00). */
(function(){
  var blok=document.getElementById('kerstgroet');
  if(!blok) return;
  if(Date.now()>=Date.parse('2027-01-07T00:00:00+01:00')){blok.remove();return;}
  var knop=blok.querySelector('.kerst-toggle');
  var beeld=document.getElementById('kerstgroet-beeld');
  knop.hidden=false;
  knop.addEventListener('click',function(){
    var open=knop.getAttribute('aria-expanded')==='true';
    knop.setAttribute('aria-expanded',open?'false':'true');
    knop.textContent=open?'Kerstgroet tonen':'Kerstgroet verbergen';
    beeld.hidden=open;
    blok.classList.toggle('ingeklapt',open);
  });
})();
