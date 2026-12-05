/** @komerce-arch-lite
 * @role scanner-token-revocation
 * @domain auth-identity
 * @layer service
 * @owner backend-core
 * @purpose Révoquer un jeton scanner déjà authentifié, sans révoquer sa session parente.
 * @db-read none
 * @db-write revoked_tokens
 * @impact-areas auth, security
 */
'use strict';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
async function revokeScannerToken(q,{jti,expires}={}){
  if(!q||typeof q.query!=='function'||typeof jti!=='string'||!UUID.test(jti)||!Number.isSafeInteger(expires)||expires<=0)
    throw new TypeError('Invalid scanner revocation identity');
  await q.query('INSERT INTO revoked_tokens (jti,expires_at) VALUES ($1,to_timestamp($2)) ON CONFLICT (jti) DO NOTHING',[jti,expires]);
}
module.exports={revokeScannerToken};
