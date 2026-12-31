// The merchant demo's own look: navy on white and pale grey, with one bright colour. Each colour is named for its job, so that
// one can change without another. Indigo is only what can be pressed or is chosen (--action). Slate is money: dark for what the
// store counted (--counted), pale for what Razorpay took, and a week earlier (--took). Orange is only ever paid but not counted,
// and an empty dashed outline is what nothing explains.
// tests/merchant-demo-colours.test.mjs holds every pair to its contrast.
import font from './font.json' with { type: 'json' };

export const PAINT = `@font-face{font-family:Anek;src:url(data:font/woff2;base64,${font.anek}) format("woff2");font-weight:400 800;font-stretch:75% 125%}
:root{color-scheme:light dark;--page:#f6f8fb;--paper:#ffffff;--ink:#1b2540;--muted:#566178;--rule:#dfe4ec;--edge:#c3cbd8;--action:#5548e0;--action-soft:#ecebfd;--on-action:#ffffff;--counted:#46536f;--took:#8894ab;--slip:#e56a0c;--strip:#1b2540;--on-strip:#ffffff;--card:var(--paper);--line:var(--rule);--note:var(--page)}
@media (prefers-color-scheme:dark){:root{--page:#0f1422;--paper:#171d2e;--ink:#e8ecf5;--muted:#a3aec4;--rule:#2b3449;--edge:#465069;--action:#a9a3ff;--action-soft:#2a2a56;--on-action:#14122e;--counted:#a9b5cc;--took:#66738d;--slip:#e87a22;--strip:#0a0e19}}
*{box-sizing:border-box}[hidden]{display:none!important}`;
