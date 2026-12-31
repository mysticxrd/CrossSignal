// The merchant demo's own look. Its colours are a painted shop shutter: mint, deep green and tangerine on white. Each means
// one thing wherever money is drawn: green is what the store counted, tangerine is paid but not counted, and an empty dashed
// outline is what nothing explains.
import font from './font.json' with { type: 'json' };

export const PAINT = `@font-face{font-family:Anek;src:url(data:font/woff2;base64,${font.anek}) format("woff2");font-weight:400 800;font-stretch:75% 125%}
:root{color-scheme:light dark;--paper:#fff;--field:#b4e3cd;--slip:#ff8b3d;--ink:#0c3b2e;--on-ink:#fff;--on-slip:#0c3b2e;--muted:#456458;--soft:#e9f6ef;--rule:#c0d6cb;--card:var(--paper);--line:var(--rule);--note:var(--soft)}
@media (prefers-color-scheme:dark){:root{--paper:#0a2a21;--field:#15503d;--slip:#ff8b3d;--ink:#d2f3e3;--on-ink:#0a2a21;--muted:#a2c9b7;--soft:#113a2d;--rule:#2f6552}}
*{box-sizing:border-box}[hidden]{display:none!important}`;
