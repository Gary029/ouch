// Get-started admin page harness entry: dark tokens on ?theme=dark, then the real page code.
import { darkTokens } from './tokens.js';
if (new URLSearchParams(location.search).get('theme') === 'dark') darkTokens();
await import('../../forge/static/admin/src/main.js');
