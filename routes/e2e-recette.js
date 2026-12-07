/**
 * @komerce-arch
 * @role          e2e-recette-api
 * @domain        market-delegation
 * @layer         route
 * @criticality   critical
 * @inputs        authenticated canonical session, typed E2E requests
 * @outputs       explicit grant or canonical simulated shipment result
 * @depends       middleware/auth, middleware/rate-limit, services/e2e-recette-session
 * @db-read       none
 * @db-write      none
 * @db-write-via:e2e-recette-session e2e_recette_grants, e2e_recette_requests, e2e_recette_action_audit
 * @doctrine      no_generic_proxy, staging_only, canonical_session_only
 * @impact-areas  authorization, logistics, recette
 */
'use strict';
const router=require('express').Router();
const {authenticate,requireRole}=require('../middleware/auth');
const {authLimiter}=require('../middleware/rate-limit');
const service=require('../services/e2e-recette-session');
const {recetteEnabled}=require('../services/e2e-recette-eligibility');
router.use((_req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  if(!recetteEnabled())return res.status(404).json({code:'E2E_RECETTE_DISABLED'});
  next();
});
router.use(authenticate,requireRole(['admin','market_operator']));
function wrap(handler) {
  return async(req,res,next)=>{
    try {return res.json(await handler(req));}
    catch(e){if(Number.isInteger(e.status)&&e.status>=400&&e.status<500)return res.status(e.status).json({code:e.code||'E2E_REFUSED'});return next(e);}
  };
}
router.get('/context',wrap(req=>service.context(req.user,req.auth)));
router.post('/requests',authLimiter,wrap(req=>service.requestGrant(req.user,req.auth,req.body)));
router.post('/requests/:id/approve',authLimiter,requireRole(['admin']),wrap(req=>service.approve(req.user,req.auth,req.params.id)));
router.post('/grants/:id/revoke',authLimiter,wrap(req=>service.revoke(req.user,req.auth,req.params.id)));
router.post('/actions',authLimiter,wrap(req=>service.act(req.user,req.auth,req.body)));
module.exports=router;
