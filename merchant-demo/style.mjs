// The merchant demo's own look. Its colours are a painted shop shutter: mint, deep green and tangerine on white. Each means
// one thing wherever money is drawn: green is what the store counted, tangerine is paid but not counted, and an empty dashed
// outline is what nothing explains.
import font from './font.json' with { type: 'json' };

// The font and the colours, which the dashboard shares (dashboard-style.mjs).
export const PAINT = `@font-face{font-family:Anek;src:url(data:font/woff2;base64,${font.anek}) format("woff2");font-weight:400 800;font-stretch:75% 125%}
:root{color-scheme:light dark;--paper:#fff;--field:#b4e3cd;--slip:#ff8b3d;--ink:#0c3b2e;--on-ink:#fff;--on-slip:#0c3b2e;--muted:#456458;--soft:#e9f6ef;--rule:#c0d6cb;--card:var(--paper);--line:var(--rule);--note:var(--soft)}
@media (prefers-color-scheme:dark){:root{--paper:#0a2a21;--field:#15503d;--slip:#ff8b3d;--ink:#d2f3e3;--on-ink:#0a2a21;--muted:#a2c9b7;--soft:#113a2d;--rule:#2f6552}}
*{box-sizing:border-box}[hidden]{display:none!important}`;

export const STYLE = `${PAINT}
body{margin:0;background:var(--paper);color:var(--ink);font:18px/1.45 Anek,system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h1,h2,h3,p,dl,dd,ul,figure{margin:0;padding:0}
main{container-type:inline-size;min-height:100dvh;display:flex;flex-direction:column}
h1{font-size:clamp(36px,5.4cqi,68px);line-height:1;font-weight:700;font-stretch:80%;letter-spacing:-.01em;text-wrap:balance}h1:focus{outline:none}
.muted,.standing{color:var(--muted);font-size:16px}.time{white-space:nowrap}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}

.strip{background:var(--ink);color:var(--on-ink);font-size:15.5px}.strip summary{padding:10px var(--side)}.strip span{text-decoration:underline;text-underline-offset:3px;white-space:nowrap}
.strip :focus-visible{outline-color:var(--on-ink);outline-offset:-4px}.strip dl{padding:8px var(--side) 24px;display:grid;gap:16px 40px}.strip dt{font-weight:700;font-size:20px}

main{--side:20px}
[data-screen]{flex:1;display:grid;grid-template:auto auto 1fr/minmax(0,1fr)}
.say{padding:24px var(--side) 20px}.say p{margin-top:12px;max-width:32em;text-wrap:pretty}
.stage{background:var(--field);padding:20px var(--side)}
.do{padding:20px var(--side) 40px;max-width:44em}

/* Money, drawn to scale. The parts of the bar have outlines and not borders, which would add to their height. */
.columns{display:grid;grid-template-columns:1fr 1fr;gap:16px;height:210px}.columns>div{display:flex;flex-direction:column;min-height:0}
.tower{flex:1;display:flex;flex-direction:column;min-height:0}.tower i{display:block}
.counted{background:var(--ink)}.missing{border:2px dashed var(--ink);border-bottom:0}
.columns p{margin-top:10px;line-height:1.2}.columns b{display:block;font-size:24px;white-space:nowrap}
.gap{display:grid;grid-template-columns:clamp(64px,30%,220px) 1fr;gap:18px}
.bar{display:flex;flex-direction:column;gap:4px}.bar i{min-height:4px}.bar i,.key{outline:2px solid var(--ink);outline-offset:-2px}.key{display:inline-block;width:16px;height:16px;margin-right:8px;vertical-align:-2px}
.explained{background:var(--slip)}.untimed{background:repeating-linear-gradient(45deg,var(--slip) 0 5px,transparent 5px 10px)}.unexplained.unexplained{outline-style:dashed}
.parts{display:flex;flex-direction:column;gap:4px}.parts dt{font-weight:600}.parts dd{line-height:1.3}.parts b{font-size:30px;line-height:1.1;white-space:nowrap}.parts .standing{color:var(--ink)}.found .standing{margin-right:16px}
.receipts{display:block;width:100%;height:230px;margin-top:-20px;overflow:visible}
.receipts path{fill:var(--slip);stroke:var(--ink);stroke-width:2;stroke-linejoin:round}.receipts .lines{fill:none;stroke:var(--on-slip);opacity:.6}.now path{fill:var(--ink)}.now .lines{fill:none;stroke:var(--on-ink)}.receipts .tick{fill:none;stroke:var(--on-ink);stroke-width:6;stroke-linecap:round}.receipts .under{stroke:var(--ink)}
.days{display:grid;grid:minmax(0,1fr) auto/auto-flow minmax(0,1fr);gap:10px 16px;height:270px;padding-top:20px}.days p{line-height:1.2}.days b{display:block;font-size:20px;white-space:nowrap}
.day{position:relative}.day>i{position:absolute;left:0;right:0;bottom:0}.stuck{background:var(--slip);border:2px solid var(--ink)}.before{display:block;border-bottom:3px solid var(--field)}.day .usual{border-top:3px dashed var(--ink);translate:0 -3px}.day .within{border-color:var(--on-ink);translate:none}.day span{position:absolute;left:0;margin-bottom:3px;padding:0 0 5px;font-size:16px;line-height:1}.day .in{color:var(--on-ink);background:var(--ink);margin-bottom:4px;padding:2px 8px}.day .below{translate:0 100%;margin-bottom:-5px}

/* What a person can press. */
button,.go{font:inherit;color:inherit;cursor:pointer}
.go,[data-decide]{display:inline-flex;align-items:center;justify-content:center;min-height:56px;padding:8px 28px;border:2px solid var(--ink);border-radius:6px;background:none;font-size:20px;font-weight:600;text-decoration:none;width:100%}
.go{background:var(--ink);color:var(--on-ink)}
@media (hover:hover){[data-decide]:not(.go,:disabled):hover{background:var(--soft)}.go:not(:disabled):hover{background:color-mix(in srgb,var(--ink) 84%,var(--paper))}}:is(.go,[data-decide]):not(:disabled):active{transform:translateY(2px)}
[data-decide]{padding-inline:12px}noscript p{padding:12px var(--side);background:var(--soft)}
button:disabled{background:none;color:var(--muted);border-style:dashed;cursor:not-allowed}
[data-when=""]{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:20px}[data-when=""] p{grid-column:1/-1}[data-when] p{margin-bottom:12px}[data-when]:not([data-when=""]){margin-top:20px}
[data-open],[data-go]:not(.go),[data-next] a:not(.go){display:inline-flex;align-items:center;min-height:44px;margin:0 24px 0 0;padding:0;border:0;background:none;color:inherit;text-align:left;text-decoration:underline;text-underline-offset:4px;text-decoration-thickness:1px}
:is([data-open],[data-go]:not(.go),[data-next] a:not(.go)):hover{text-decoration-thickness:3px}
.ways{margin-top:20px}

/* What opens. */
summary{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:52px;padding:8px 0;cursor:pointer;font-weight:600;list-style:none}summary::-webkit-details-marker{display:none}
summary::after{content:"";flex:none;width:9px;height:9px;margin:-5px 6px 0 0;border:solid;border-width:0 2px 2px 0;transform:rotate(45deg)}[open]>summary::after{transform:rotate(225deg);margin-top:5px}
.strip summary{display:block;font-weight:400;min-height:48px;padding-block:12px;line-height:24px}.strip summary::after{display:inline-block;margin:0 0 3px 10px}.do summary:hover{text-decoration:underline;text-underline-offset:4px}
.do details{border-bottom:1px solid var(--rule)}.do>details:first-of-type{margin-top:20px;border-top:1px solid var(--rule)}.do details>:not(summary):last-child{margin-bottom:20px}
.do ul:not([role]){padding-left:20px}.do details p{margin:0 0 10px}[role=list]{list-style:none}
.found li{padding-bottom:16px}.checks{padding-left:20px}.checks li:last-child details{border:0}.checks summary{font-weight:400}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:20px}.figures:not(:last-child){margin-bottom:20px}.figures b{display:block;font-size:24px;line-height:1.2}
.limits{background:var(--soft);padding:16px 20px;border-radius:6px;display:grid;gap:14px}.limits b,.limits span{display:block;line-height:1.3}.limits b{font-weight:600}
[data-next]{margin-top:32px;border-top:1px solid var(--rule);padding-top:16px}
[data-next]:has(.go){border:0;border-radius:6px;background:var(--field);padding:20px}[data-next] h2{font-size:24px;line-height:1.15;margin-bottom:14px}

/* Side by side when there is room for both, with or without the evidence panel beside them. */
@container (min-width:840px){
.strip{--side:40px}.strip dl{grid-template-columns:repeat(3,1fr);font-size:17px}
[data-screen]{--side:clamp(32px,5cqi,80px);grid-template:auto 1fr/minmax(0,9fr) minmax(0,11fr);background:linear-gradient(var(--field),var(--field)) 0/45% 100% no-repeat}
.stage{grid-area:1/1/3/2;position:sticky;top:0;align-self:start;height:calc(100dvh - 48px);min-height:400px;max-height:760px;display:flex;flex-direction:column;background:none;padding-block:clamp(32px,9vh,88px) 40px}
.say{grid-area:1/2;padding-top:clamp(32px,9vh,88px)}.do{grid-area:2/2}.say p{font-size:20px}
.columns,.gap,.days,.receipts{flex:1;height:auto;min-height:0}.columns{gap:24px}.columns b{font-size:clamp(24px,3.1cqi,32px)}.parts b{font-size:clamp(28px,3.6cqi,40px)}.days b{font-size:clamp(18px,2.15cqi,28px)}
.receipts{margin-top:calc(-1*clamp(32px,9vh,88px))}
.go{width:auto;min-width:260px}[data-when=""]{max-width:460px}[data-when=""] .go{min-width:0}
}
@media (max-height:448px){.stage{position:static}}
@container (max-width:350px){.columns{height:190px}.say{padding-block:16px 14px}.stage,.do{padding-top:14px}.parts b{font-size:26px}.days b{font-size:17px}}
@container (min-width:600px) and (max-width:839px){.columns,.days{height:340px}.gap{height:300px}.receipts{height:320px}}
/* The one thing that moves by itself: each order is ticked as the store starts to count it. */
@media (prefers-reduced-motion:no-preference){[data-screen=approve] .tick{animation:tick .28s cubic-bezier(.2,.9,.3,1) both;animation-delay:calc(.25s + var(--n)*.09s);transform-box:fill-box;transform-origin:center}[data-screen=approve] .now path:first-child{animation:count .2s both;animation-delay:calc(.25s + var(--n)*.09s)}
@keyframes tick{from{opacity:0;scale:2.4}}@keyframes count{from{fill:var(--slip)}}}
@media (forced-colors:active){.counted{background:CanvasText}.explained,.untimed,.stuck{forced-color-adjust:none}.day .within,.before{border-color:Canvas}.day .in{forced-color-adjust:none;color:Canvas;background:CanvasText}}

/* The evidence panel, which every page that shows it styles for itself through these names. */
.evidence-panel{font:17px/1.45 Anek,system-ui,sans-serif}.evidence-bar button{border-width:2px;font-weight:600}.evidence-note{color:var(--ink)}
.evidence-panel h2{font-size:26px;line-height:1.1}.evidence-panel :focus-visible{outline-color:var(--ink)}.evidence-body p{margin:8px 0}.evidence-body ul{padding-left:20px}.evidence-body dt{font-weight:600}
`;
