// Atlassian dark-theme design tokens, as Jira sets them on an app's iframe. Used by both harness entries.
export function darkTokens() {
  const s = document.documentElement.style;
  Object.entries({
    '--ds-text': '#b6c2cf', '--ds-text-subtle': '#9fadbc', '--ds-text-subtlest': '#8c9bab', '--ds-surface': '#1d2125',
    '--ds-surface-sunken': '#161a1d', '--ds-surface-overlay': '#282e33', '--ds-border': '#a6c5e229',
    '--ds-text-danger': '#fd9891', '--ds-background-danger': '#42221f', '--ds-border-danger': '#e2483d', '--ds-icon-danger': '#f15b50',
    '--ds-text-warning': '#fec195', '--ds-background-warning': '#332e1b', '--ds-text-success': '#7ee2b8',
    '--ds-background-success': '#1c3329', '--ds-icon-success': '#2abb7f', '--ds-background-neutral': '#a1bdd914',
    '--ds-background-selected': '#1c2b41', '--ds-text-selected': '#579dff', '--ds-border-selected': '#579dff',
    '--ds-border-focused': '#85b8ff', '--ds-link': '#579dff', '--ds-background-brand-bold': '#579dff', '--ds-text-inverse': '#1d2125',
    '--ds-background-disabled': '#bcd6f00a', '--ds-background-danger-bold': '#f87168', '--ds-background-warning-bold': '#f5cd47', '--ds-background-success-bold': '#4bce97', '--ds-text-warning-inverse': '#1d2125', '--ds-text-disabled': '#bfdbf847',
  '--ds-icon-warning': '#fea362', '--ds-background-input': '#22272b', '--ds-border-input': '#738496', '--ds-background-neutral-hovered': '#a6c5e229',
  }).forEach(([k, v]) => s.setProperty(k, v));
  document.documentElement.style.colorScheme = 'dark';
  document.documentElement.dataset.colorMode = 'dark';
}
