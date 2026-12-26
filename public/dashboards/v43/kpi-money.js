/* Shared display-only formatting for projected KPI amounts. No FX, sums or rounding. */
(function (root) {
  'use strict';
  const integer = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  function fmt(value, unit) {
    // Preserve the server's decimal string, without coercion to zero or rounding.
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
    if (!match || typeof unit !== 'string' || !/^[A-Z]{3}$/.test(unit) || unit === 'XXX') return null;
    const digits = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: unit }).resolvedOptions().minimumFractionDigits;
    // Seuls des zéros sans valeur au-delà des décimales de la devise sont retirés (435000.0000 XAF → 435 000 XAF).
    const decimals = (match[3] || '').replace(/0+$/, '').padEnd(digits, '0');
    return match[1] + integer.format(BigInt(match[2])) + (decimals ? ',' + decimals : '') + ' ' + unit;
  }
  // Counts are server facts, not monetary values or booleans. Keep zero
  // explicit, reject unavailable/malformed values, and never aggregate here.
  function count(value) {
    if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) return null;
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    return /^\d+$/.test(String(value)) ? String(value) : null;
  }
  const api = { fmt, count };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43KpiMoney = api;
})(typeof window !== 'undefined' ? window : globalThis);
