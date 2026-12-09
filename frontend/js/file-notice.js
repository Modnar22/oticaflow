/* Aberto direto do disco (file://), o navegador não carrega módulos ES: explica como abrir. */
(function () {
  if (location.protocol !== 'file:') return;
  document.addEventListener('DOMContentLoaded', function () {
    var n = document.getElementById('fileNotice');
    if (n) n.hidden = false;
    document.body.classList.remove('booting');
  });
})();
