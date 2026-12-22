'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { credentialLink, sendCredentialLink } = require('../../services/credential-invitation-email');

describe('credential invitation delivery', () => {
  const token = 'a'.repeat(64);
  const env = process.env;
  const originalFetch = global.fetch;
  beforeEach(() => {
    process.env = { ...env, APP_URL: 'https://example.test', BREVO_API_KEY: 'mock', BREVO_SENDER_EMAIL: 'sender@example.test' };
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
  });
  afterEach(() => { process.env = env; global.fetch = originalFetch; });
  it('keeps the activation token in the fragment, never the query', () => {
    const url = new URL(credentialLink(token, 'account_activation'));
    expect(url.pathname).toBe('/activate-account.html');
    expect(url.search).toBe('');
    expect(url.hash).toBe('#token=' + token);
  });
  it('rejects invalid tokens and insecure origins before sending', async () => {
    expect(() => credentialLink('bad', 'account_activation')).toThrow();
    process.env.APP_URL = 'http://example.test';
    expect(await sendCredentialLink({ email: 'user@example.test', token, purpose: 'account_activation' })).toEqual({ sent: false, reason: 'origin_not_configured' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it('sends only through the mocked provider and reports rejection', async () => {
    const input = { email: 'user@example.test', token, purpose: 'account_activation' };
    expect(await sendCredentialLink(input)).toEqual({ sent: true, reason: null });
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.to).toEqual([{ email: input.email }]);
    expect(body.htmlContent).toContain('#token=' + token);
    global.fetch.mockResolvedValueOnce({ ok: false });
    expect(await sendCredentialLink(input)).toEqual({ sent: false, reason: 'provider_rejected' });
  });
});
