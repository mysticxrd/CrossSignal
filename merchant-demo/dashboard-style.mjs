// How the dashboard looks: the merchant demo's own colours and font (style.mjs), set close enough to see a store at once.
// Green is what the store counted, tangerine is paid but not counted, and a dashed outline is what nothing explains.
import { PAINT } from './style.mjs';

export const DASHBOARD_STYLE = `${PAINT}
html{scroll-padding-top:72px}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.4 Anek,system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h1,h2,p,dl,dd,ul{margin:0;padding:0}ul{list-style:none}button{font:inherit;color:inherit;cursor:pointer}
h1{font-size:34px;line-height:1.05;font-weight:700;font-stretch:82%;letter-spacing:-.01em}h2{font-size:18px;line-height:1.25;font-weight:600}
:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
.note{font-size:14.5px;color:var(--muted);max-width:75ch}
summary{cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}

/* The notice stays at the top of the window, and scrolls inside itself when it is opened on a small one. */
.strip{position:sticky;top:0;z-index:2;background:var(--ink);color:var(--on-ink);font-size:14.5px}.strip summary{padding:11px 20px;line-height:22px}.strip span{text-decoration:underline;text-underline-offset:3px;white-space:nowrap}
.real{padding:2px 20px 16px;max-height:60dvh;overflow:auto;display:grid;gap:10px}.real p{max-width:80ch}.strip :focus-visible{outline-color:var(--on-ink);outline-offset:-4px}

.app{display:grid;grid-template-columns:208px minmax(0,1fr);min-height:calc(100dvh - 44px)}
nav{background:var(--field);padding:20px 0}.brand{font-weight:700;font-size:21px;font-stretch:85%;padding:0 18px 18px}
nav button{display:grid;gap:1px;width:100%;text-align:left;padding:12px 18px 13px;border:0;background:none;line-height:1.3}nav b{font-size:17px;font-weight:600}
nav [aria-current=true]{background:var(--paper);box-shadow:inset 6px 0 var(--ink)}nav [aria-current=false]:hover{background:color-mix(in srgb,var(--paper) 35%,transparent)}nav :focus-visible{outline-offset:-4px}
main{padding:20px 28px 60px;container-type:inline-size;max-width:1360px}header{margin-bottom:18px}header p{margin-top:4px}
.grid{display:grid;grid-template-columns:minmax(0,1fr);gap:28px 40px}@container (min-width:860px){.grid{grid-template-columns:minmax(0,1fr) 300px}}
.figures{display:flex;gap:8px 36px;flex-wrap:wrap}dt{font-size:15px}.figures dt{color:var(--muted)}.figures dd{font-size:26px;line-height:1.1;font-weight:600}small{margin-left:8px;font-size:14px;color:var(--muted);font-weight:400}

/* Money, drawn to scale. Every bar in the chart has the same bottom and the same scale. */
.plot{display:grid;grid-template-columns:38px minmax(0,1fr);margin-top:34px}.axis,.days{position:relative;height:230px}.axis span{position:absolute;right:8px;translate:0 50%;font-size:13px;line-height:1;color:var(--muted);white-space:nowrap}
.days{display:flex}.days hr{position:absolute;left:0;right:0;margin:0;border:0;border-top:1px solid var(--rule)}
.day{flex:1;min-width:0;position:relative;display:flex;justify-content:center;border-radius:4px}.day:hover{background:color-mix(in srgb,var(--field) 35%,transparent)}
.day>span{position:absolute;top:100%;margin-top:6px;font-size:13.5px;color:var(--muted);white-space:nowrap}.alerted>span{color:var(--ink);font-weight:700}
.tube{position:relative;width:30px;height:100%}.tube i{position:absolute;left:0;right:0;bottom:0}
.counted{background:var(--ink)}.uncounted{background:var(--slip)}.untimed{background:repeating-linear-gradient(45deg,var(--slip) 0 5px,transparent 5px 10px)}.missing{border:1.5px dashed var(--ink)}
.tube .uncounted{outline:1px solid var(--paper)}.tube .missing{border-block:0}
.tube .before{left:-7px;right:-7px;height:3px;background:var(--ink);translate:0 50%;outline:1.5px solid var(--paper)}
.tube em{position:absolute;left:50%;translate:-50% 0;margin-bottom:5px;padding:0 3px;line-height:1.15;background:var(--paper);font-style:normal;font-weight:600;font-size:15px;white-space:nowrap}.alerted em{font-weight:700;font-size:18px}
.legend{display:flex;flex-wrap:wrap;gap:4px 18px;margin:38px 0 6px;font-size:14.5px}:is(.legend,dt) i{display:inline-block;width:12px;height:12px;margin-right:7px;vertical-align:-1px}.legend .before{height:3px;width:16px;background:var(--ink);vertical-align:4px}
.tip{position:fixed;z-index:1;background:var(--ink);color:var(--on-ink);padding:8px 12px;border-radius:5px;font-size:14px;line-height:1.4;white-space:pre;pointer-events:none}

main summary{width:max-content;padding:10px 0;font-size:15px;text-decoration:underline;text-underline-offset:3px}main summary:hover{text-decoration-thickness:2px}
.scroll{overflow:auto;max-width:640px}table{border-collapse:collapse;width:100%;font-size:15px;white-space:nowrap}th,td{padding:7px 0 7px 14px;text-align:right;font-weight:400}:is(th,td):first-child{text-align:left;padding-left:0}thead{color:var(--muted)}tbody tr{border-top:1px solid var(--rule)}

.split{display:flex;gap:2px;height:28px;margin:14px 0}.gap dl{display:flex;flex-wrap:wrap;gap:14px 40px}.gap dd b{font-size:22px;font-weight:600;margin-right:10px}
.standing{display:inline-block;font-size:13.5px;line-height:1.2;padding:3px 8px;border-radius:4px;border:1.5px solid var(--ink);vertical-align:2px}.confirmed{background:var(--ink);color:var(--on-ink)}.unknown{border-style:dashed}

@media (max-width:820px){.app{grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr}nav{display:grid;grid-template-columns:1fr 1fr;padding:12px 0 0}.brand{grid-column:1/-1;padding:0 16px 8px}nav button{padding:12px 16px;align-content:start}nav [aria-current=true]{box-shadow:inset 0 5px var(--ink)}
main{padding:18px 16px 48px}.strip summary{padding:8px 16px;line-height:20px}.real{padding-inline:16px}h1{font-size:30px}.figures{gap:8px 24px}.figures dd{font-size:22px}.tube{width:clamp(14px,5vw,30px)}.tube .before{left:-4px;right:-4px}}
/* With no room for every date, a marked day keeps its own. */
@container (max-width:460px){.day>span{font-size:12.5px}.day:not(.crossed):is(:nth-of-type(even),:has(+.crossed),.crossed+.day)>span{visibility:hidden}table{font-size:14px}:is(th,td){padding-left:8px}thead th{white-space:normal}}
/* Where the reader's own colours replace the page's, what is only a fill keeps one. */
@media (forced-colors:active){.counted,.before{forced-color-adjust:none;background:CanvasText!important;outline-color:Canvas!important}.uncounted,.untimed{forced-color-adjust:none}nav [aria-current=true]{border-left:6px solid}}
`;
