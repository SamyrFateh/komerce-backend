/**
 * @komerce-arch-lite
 * @role          market-team-mode-panel
 * @domain        market-control-plane
 * @layer         front
 * @owner         backend-core
 * @purpose       « Seul » ou « En équipe » par marché, et la liste à relire de ce qu'une seule personne a fait de bout en bout.
 * @depends       /api/admin/markets/team-modes, /api/admin/markets/:code/team-mode, /api/admin/markets/solo-operations/review
 * @used-by       scripts/v43-front/b5-boot.js
 * @db-read none
 * @db-write none
 * @impact-areas  market-control-plane
 */
(function (root) {
  'use strict';
  const BASE = '/api/admin/markets';
  const MODES = [['SOLO', 'Seul'], ['TEAM', 'En équipe']];
  const KINDS = { CASH_REFUND: 'Remboursement en espèces', MOBILE_REFUND: 'Remboursement Mobile Money', CASH_CONTROL: 'Dépôt d’espèces contrôlé', CASH_DESTINATION: 'Compte de dépôt activé', BOX_HANDOVER: 'KOMBOX remise au transitaire' };
  const amount = item => item.amount == null ? '' : Number(item.amount).toLocaleString('fr-FR') + ' ' + item.currency;

  async function mount(host, { fetch: fetchImpl = root.fetch.bind(root), confirm = text => root.confirm(text), names = {} } = {}) {
    const doc = host.ownerDocument;
    const el = (tag, text, parent, cls) => { const n = doc.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; if (parent) parent.append(n); return n; };
    const button = (text, parent, run, cls) => { const b = el('button', text, parent, cls); b.type = 'button'; b.disabled = busy; b.addEventListener('click', run); return b; };
    const name = code => names[code] || code;
    let data = null, busy = false, note = ['', false];
    const call = async (url, method = 'GET', body) => {
      const res = await fetchImpl(url, { method, credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw Error(out?.error || 'Demande refusée (' + res.status + ').');
      return out;
    };
    const act = async (work, done) => {
      if (busy) return; busy = true; draw();
      try { await work(); data = await call(BASE + '/team-modes'); note = [done, false]; } catch (e) { note = [e.message, true]; }
      busy = false; draw();
    };
    const choose = (code, mode) => {
      if (mode === 'SOLO' && !confirm(name(code) + ' : une seule personne pourra rembourser un client, déposer et contrôler les espèces, et remettre une KOMBOX au transitaire. Ces gestes resteront dans la liste à relire. Continuer ?')) return;
      return act(() => call(BASE + '/' + encodeURIComponent(code) + '/team-mode', 'PUT', { mode }), name(code) + (mode === 'SOLO' ? ' : une seule personne peut aller au bout.' : ' : deux personnes sont de nouveau exigées.'));
    };
    function draw() {
      host.replaceChildren();
      const card = el('section', null, host, 'km-team');
      el('h2', 'Seul ou en équipe', card);
      el('p', 'Seul : une personne fait tout. En équipe : une deuxième personne valide les remboursements, les dépôts d’espèces et la remise au transitaire.', card);
      const status = el('p', note[0], card, 'km-team-note' + (note[1] ? ' is-bad' : '')); status.setAttribute('role', 'status');
      const list = el('div', null, card, 'km-team-markets');
      for (const row of data.markets.filter(x => !Object.keys(names).length || names[x.market_code])) {
        const line = el('div', null, list), group = (el('strong', name(row.market_code), line), el('div', null, line, 'km-team-choice'));
        group.setAttribute('role', 'group'); group.setAttribute('aria-label', name(row.market_code));
        for (const [mode, label] of MODES) { const b = button(label, group, () => { if (row.team_mode !== mode) return choose(row.market_code, mode); }); b.dataset.teamMode = mode; b.dataset.market = row.market_code; b.setAttribute('aria-pressed', String(row.team_mode === mode)); }
      }
      const open = data.operations.filter(x => !x.reviewed_at);
      if (!data.operations.length && !data.markets.some(x => x.team_mode === 'SOLO')) return;
      el('h3', 'Fait par une seule personne' + (open.length ? ' · ' + open.length + ' à relire' : ''), card);
      if (!open.length) { el('p', data.operations.length ? 'Tout est relu.' : 'Rien pour le moment.', card); return; }
      const todo = el('div', null, card, 'km-team-solo');
      for (const item of open) {
        const line = el('div', null, todo), text = el('div', null, line); el('strong', KINDS[item.kind] || 'Opération', text);
        el('small', [item.label, name(item.market_code), amount(item), item.actor_name, new Date(item.occurred_at).toLocaleDateString('fr-FR')].filter(Boolean).join(' · '), text);
        button('C’est relu', line, () => act(() => call(BASE + '/solo-operations/review', 'POST', { kind: item.kind, ref_id: item.ref_id }), 'Opération relue.'));
      }
    }
    data = await call(BASE + '/team-modes'); draw();
  }
  const api = { mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KomerceMarketTeamMode = api;
}(typeof window !== 'undefined' ? window : globalThis));
