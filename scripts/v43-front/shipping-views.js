/**
 * Rendu Expéditions & douane V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (shipping-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de shipping-reader.js. Ici : refus par rôle et par
 * marché, sélecteur de marché, et « Autres actions » (ce qui sort de la maquette : montants et dossiers de douane du serveur). Aucun calcul ; les gestes de transit (lot C) passent par shipping-writer.js.
 */
(function (root) {
  'use strict';
  const R = () => root.V43ShippingReader || require('./shipping-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NPT = '<div class="note" data-projection="non-projete">Non projeté : la lecture des expéditions n’est pas fournie par le serveur pour ce marché.</div>';
  const v = (x, unit) => (x == null ? 'Non projeté' : esc(x) + (unit ? ' ' + unit : ''));
  function instance(s, tab) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    E.tab = tab || '';
    return { E, ref: root.V43ShippingReference(E) };
  }
  const inp = (name, label, extra) => '<label class="field">' + label + '<input name="' + name + '" autocomplete="off"' + (extra || '') + '></label>';
  const btn = (kind, label) => '<button type="button" class="btn" data-w="' + kind + '">' + label + '</button><output data-w-out aria-live="polite"></output>';
  /** Gestes de transit (lot C) : blocs dont les envois passent par V43ShippingWriter (W.*) ; la garde et le refus sont ceux du serveur (pas de balise form : CSP, pas de soumission native). */
  function gestures(s) {
    if (!s.transit) return '';
    const refs = [...new Set((s.customs ? s.customs.shipments : []).map(d => d.journey).filter(x => x != null))];
    const parcels = s.transit.ready.concat(s.transit.inTransit).map(p => p.parcel).filter(x => x != null);
    const dl = '<datalist id="v43Journeys">' + refs.map(r => '<option value="' + esc(r) + '">').join('') + '</datalist><datalist id="v43Parcels">' + parcels.map(r => '<option value="' + esc(r) + '">').join('') + '</datalist>';
    return '<section class="panel" data-v43-gestures><h2>Gestes de transit</h2>' + dl
      + '<div data-wform="boxScan"><h3>Scanner un carton</h3>' + inp('reference', 'Dossier international', ' list="v43Journeys"')
      + '<label class="field">Étape<select name="event_type"><option value="HUB_HANDOVER">Remise du Hub (HUB_HANDOVER)</option><option value="CARRIER_ACCEPTED">Pris en charge (CARRIER_ACCEPTED)</option><option value="CARRIER_LOADED">Chargé (CARRIER_LOADED)</option></select></label>'
      + inp('qr_code', 'Code du carton') + inp('proof_ref', 'Référence de preuve') + '<label class="field"><input type="checkbox" name="confirmed"> Je confirme le geste physique après scan</label>' + btn('boxScan', 'Confirmer le scan') + '</div>'
      + '<div data-wform="transition"><h3>Changer l’étape du dossier</h3>' + inp('reference', 'Dossier international', ' list="v43Journeys"')
      + '<label class="field">Nouvelle étape<select name="to_stage"><option value="handed_over">Remis au transitaire</option><option value="forwarder_received">Reçu par le transitaire</option><option value="in_transit">En transit</option><option value="arrived">Arrivé</option><option value="customs_released">Dédouané</option></select></label>'
      + inp('proof_ref', 'Référence de preuve') + btn('transition', 'Changer l’étape') + '</div>'
      + '<div data-wform="confirmTransit"><h3>Confirmer le transit d’un colis</h3>' + inp('reference', 'Colis', ' list="v43Parcels"') + inp('notes', 'Notes') + btn('confirmTransit', 'Confirmer le transit') + '</div></section>';
  }
  function others(s) {
    const g = gestures(s);
    if (!s.customs || s.role === 'agent_transitaire') return g ? '<details open><summary>Autres actions</summary>' + g + '</details>' : '';
    const rows = s.customs.shipments.map(d => '<tr><td>' + v(d.ref) + '</td><td>' + v(d.transitaire) + '</td><td>' + v(d.mode) + '</td><td>' + v(d.cif, 'KMF') + '</td><td>' + v(d.customs, 'KMF') + '</td><td>' + v(d.freight, 'KMF') + '</td><td>' + v(d.parcels) + '</td><td>' + (d.active ? v(d.status) : 'Inactif') + '</td></tr>').join('');
    return '<details' + (g ? ' open' : '') + '><summary>Autres actions</summary>' + g + '<section class="panel"><h2>Dossiers de douane du marché</h2><p class="muted" data-shipping-candidates>Colis sans dossier : ' + esc(s.customs.candidates) + '</p>'
      + '<div class="sheet"><table class="table"><thead><tr><th>Dossier</th><th>Transitaire</th><th>Mode</th><th>Valeur CIF</th><th>Droits payés</th><th>Fret</th><th>Colis liés</th><th>État</th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="8">Aucun dossier</td></tr>') + '</tbody></table></div></section></details>';
  }
  function render(el, s, tab) {
    const { E, ref } = instance(s, tab);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = heading + (s.transit ? ref.body() : '<div class="panel"><h2>Expéditions</h2>' + NPT + '</div>');
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    if (slot) slot.innerHTML = others(s);
    return E;
  }
  const api = { render, instance, others, gestures };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ShippingViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
