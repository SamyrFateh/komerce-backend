/**
 * @komerce-arch
 * @role          sourcing-global-access-admin
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        actor_admin, target_user_id, reason
 * @outputs       sourcing_global_access_grant_state
 * @depends       services/global-authority-grants-admin.js
 * @used-by       routes/admin/users.js
 * @doctrine      global_sourcing_authority
 * @impact-areas  sourcing, authorization, admin-dashboard
 * @version       2026-12
 *
 * Façade du writer générique pour le domaine Sourcing (aucun SQL ici).
 */
'use strict';

module.exports = require('./global-authority-grants-admin').forDomain('sourcing');
