const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the screen's actual callbacks with native modal/lifecycle events.
function fixture({ state = 'active' } = {}) {
  const source = ts.createSourceFile('screen.tsx', fs.readFileSync('src/screens/StoryRoomScreen.tsx', 'utf8'),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let redirect;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'redirectToCrew') redirect = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(redirect);
  const listeners = new Set();
  const AppState = { currentState: state, addEventListener: (_event, callback) => {
    listeners.add(callback);
    return { remove: () => listeners.delete(callback) };
  } };
  const helper = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/utils/runWhenForeground.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: helper, require: () => ({ AppState }) });
  let navigations = 0;
  const mountedRef = { current: true };
  const context = {
    mountedRef, cancelSubmittedRedirectRef: { current: null },
    runWhenForeground: helper.runWhenForeground, onSceneSubmitted: () => navigations++,
  };
  vm.createContext(context);
  vm.runInContext(`const redirectToCrew = ${redirect.getText(source)}; this.request = redirectToCrew;`, context);
  return { request: context.request, navigations: () => navigations,
    change(next) { AppState.currentState = next; [...listeners].forEach(listener => listener(next)); },
    leave() { mountedRef.current = false; context.cancelSubmittedRedirectRef.current?.(); },
  };
}

test('submitting a picture redirects to Film Crew without a person-selection modal', () => {
  const f = fixture();
  f.request();
  assert.equal(f.navigations(), 1);
});

test('a submitted scene redirects once after returning to the foreground', () => {
  const f = fixture({ state: 'background' });
  f.request();
  assert.equal(f.navigations(), 0);
  f.change('active');
  assert.equal(f.navigations(), 1);
  f.change('background');
  f.change('active');
  assert.equal(f.navigations(), 1);
});

test('leaving the screen cancels a delayed submission redirect', () => {
  const f = fixture({ state: 'background' });
  f.request();
  f.leave();
  f.change('active');
  assert.equal(f.navigations(), 0);
});
