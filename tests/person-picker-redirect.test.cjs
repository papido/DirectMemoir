const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the screen's actual callbacks with native modal/lifecycle events.
function fixture({ pickerVisible = true, state = 'active' } = {}) {
  const source = ts.createSourceFile('screen.tsx', fs.readFileSync('src/screens/StoryRoomScreen.tsx', 'utf8'),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let redirect;
  let dismiss;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'redirectToCrew') redirect = node.initializer;
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === 'PersonSelectionModal') {
      dismiss = node.attributes.properties.find(attribute => attribute.name?.getText(source) === 'onDismiss').initializer.expression;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(redirect && dismiss);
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
    mountedRef, personPickerPresentedRef: { current: pickerVisible },
    crewRedirectPendingRef: { current: false }, cancelSubmittedRedirectRef: { current: null },
    runWhenForeground: helper.runWhenForeground, onSceneSubmitted: () => navigations++,
  };
  vm.createContext(context);
  vm.runInContext(`const redirectToCrew = ${redirect.getText(source)}; const dismissPicker = ${dismiss.getText(source)};
    this.request = redirectToCrew; this.dismiss = dismissPicker;`, context);
  return { request: context.request, dismiss: context.dismiss, navigations: () => navigations,
    change(next) { AppState.currentState = next; [...listeners].forEach(listener => listener(next)); },
    leave() { mountedRef.current = false; context.crewRedirectPendingRef.current = false; context.cancelSubmittedRedirectRef.current?.(); },
  };
}

test('character selection waits for native picker dismissal before opening Film Crew', () => {
  const f = fixture();
  f.request();
  assert.equal(f.navigations(), 0);
  f.dismiss();
  assert.equal(f.navigations(), 1);
});

test('a picker dismissed in the background redirects once after foreground return', () => {
  const f = fixture({ state: 'background' });
  f.request();
  f.dismiss();
  assert.equal(f.navigations(), 0);
  f.change('active');
  assert.equal(f.navigations(), 1);
  f.change('background');
  f.change('active');
  assert.equal(f.navigations(), 1);
});

test('automatic single-character selection redirects without waiting for a picker', () => {
  const f = fixture({ pickerVisible: false });
  f.request();
  assert.equal(f.navigations(), 1);
});

test('leaving the screen or cancelling the picker does not trigger a delayed redirect', () => {
  const cancelled = fixture();
  cancelled.dismiss();
  assert.equal(cancelled.navigations(), 0);
  const left = fixture();
  left.request();
  left.leave();
  left.dismiss();
  left.change('active');
  assert.equal(left.navigations(), 0);
});
