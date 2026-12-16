// Harness entry: apply the ?nogl / ?theme switches before the real panel code loads.
import { darkTokens } from './tokens.js';
const P = new URLSearchParams(location.search);
if (P.get('nogl')) {
  const o = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : o.call(this, t, ...a); };
}
if (P.get('theme') === 'dark') darkTokens();
await import('../../forge/static/panel/src/main.js');
