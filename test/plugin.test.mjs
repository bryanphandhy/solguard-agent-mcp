import test from 'node:test';
import assert from 'node:assert/strict';
import SolGuardPlugin from '../solana-agent-kit-plugin.mjs';

test('SolGuardPlugin exports valid Solana Agent Kit v2 plugin contract with all 5 CoinGecko tools', () => {
  assert.equal(SolGuardPlugin.name, 'solguard-coingecko-guardrails');
  assert.equal(SolGuardPlugin.actions.length, 5);
  assert.equal(Object.keys(SolGuardPlugin.methods).length, 5);
  for (const action of SolGuardPlugin.actions) {
    assert.ok(action.name.startsWith('SOLGUARD_'));
    assert.equal(typeof action.description, 'string');
    assert.equal(typeof action.handler, 'function');
    assert.equal(action.schema.type, 'object');
  }
  assert.doesNotThrow(() => SolGuardPlugin.initialize());
});
