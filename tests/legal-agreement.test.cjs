const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadAgreementStore() {
  const records = new Map();
  const storage = {
    getItem: async key => records.get(key) ?? null,
    setItem: async (key, value) => { records.set(key, value); },
  };
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync('src/stores/legalAgreementStore.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, { exports, Date, require: name => {
    if (name === 'zustand') return require('zustand');
    if (name === '@react-native-async-storage/async-storage') return storage;
    throw new Error(`Unexpected dependency: ${name}`);
  } });
  return { records, storage, store: exports.useLegalAgreementStore, version: exports.LEGAL_VERSION };
}

test('an acknowledgment persists with its account, date, adult declaration and policy version', async () => {
  const f = loadAgreementStore();
  await f.store.getState().accept('alice');
  const saved = JSON.parse(f.records.get('@directmemoir_legal_agreement:alice'));
  assert.equal(saved.version, f.version);
  assert.ok(Number.isFinite(Date.parse(saved.acceptedAt)));
  assert.equal(saved.adultDeclared, true);
  assert.equal(f.store.getState().acceptedAccountId, 'alice');
});

test('saved acceptance is account-specific and an old version requires renewed agreement', async () => {
  const f = loadAgreementStore();
  f.records.set('@directmemoir_legal_agreement:alice', JSON.stringify({ version: f.version, acceptedAt: new Date().toISOString(), adultDeclared: true }));
  await f.store.getState().load('bob');
  assert.notEqual(f.store.getState().acceptedAccountId, 'bob');
  await f.store.getState().load('alice');
  assert.equal(f.store.getState().acceptedAccountId, 'alice');
  f.records.set('@directmemoir_legal_agreement:bob', JSON.stringify({ version: 'old', acceptedAt: new Date().toISOString() }));
  await f.store.getState().load('bob');
  assert.notEqual(f.store.getState().acceptedAccountId, 'bob');
});

test('storage failures cannot acknowledge a policy or bypass the agreement screen', async () => {
  const f = loadAgreementStore();
  f.storage.getItem = async () => { throw new Error('unavailable'); };
  await f.store.getState().load('alice');
  assert.equal(f.store.getState().acceptedAccountId, null);
  assert.equal(f.store.getState().loadingAccountId, null);
  f.storage.setItem = async () => { throw new Error('full'); };
  await assert.rejects(f.store.getState().accept('alice'), /full/);
  assert.equal(f.store.getState().acceptedAccountId, null);
});

test('corrupt records never count as an acknowledgment', async () => {
  const f = loadAgreementStore();
  f.records.set('@directmemoir_legal_agreement:alice', '{not json');
  await f.store.getState().load('alice');
  assert.equal(f.store.getState().acceptedAccountId, null);
  f.records.set('@directmemoir_legal_agreement:alice', JSON.stringify({ version: f.version, acceptedAt: new Date().toISOString() }));
  await f.store.getState().load('alice');
  assert.equal(f.store.getState().acceptedAccountId, null);
});
