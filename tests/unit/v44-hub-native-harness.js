'use strict';
const vm = require('node:vm');
const hubPost = require('../../public/dashboards/v44/bridge/hub-post.js');
function mountHub(source, context) {
  if (typeof hubPost.keepView !== 'function') throw new Error('HUB_POST_CONTRACT_INVALID');
  context.window.KomerceV44HubPost = hubPost;
  context.window.crypto = require('node:crypto').webcrypto;
  context.markets = {};
  if (!context.document.body) context.document.body = { querySelector: () => null };
  else if (!context.document.body.querySelector) context.document.body.querySelector = () => null;
  if (typeof context.scannerEnabled === 'undefined') context.scannerEnabled = false;
  context.v43SyncUpstream = jest.fn();
  if (context.window.frameElement && typeof context.window.frameElement.getClientRects !== 'function') {
    context.window.frameElement.getClientRects = () => [];
  }
  if (context.app && !context.app.dataset) context.app.dataset = {};
  if (!context.window.setInterval) context.window.setInterval = (...args) => setInterval(...args);
  if (!context.window.clearInterval) context.window.clearInterval = (...args) => clearInterval(...args);
  return vm.runInNewContext(source, context);
}
module.exports = { mountHub };
