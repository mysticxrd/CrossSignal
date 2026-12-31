// How the dashboard looks: the merchant demo's own colours and font (style.mjs), set close enough to see a store at once.
import { PAINT } from './style.mjs';

export const DASHBOARD_STYLE = `${PAINT}
html{scroll-padding:72px 0 16px}
body{margin:0;background:var(--page);color:var(--ink);font:16px/1.4 Anek,system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h1,h2,p,dl,dd,ul,ol{margin:0;padding:0}ul,ol{list-style:none}button{font:inherit;color:inherit;cursor:pointer}
h1{font-size:44px;line-height:1;font-weight:700;font-stretch:78%;letter-spacing:-.01em}h2{font-size:22px;line-height:1.15;font-weight:600;font-stretch:88%}h3{margin:0;font-size:16px;font-weight:600}
:focus-visible{outline:3px solid var(--action);outline-offset:2px}:is(h1,h2):focus{outline:none}.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.note{font-size:14px;color:var(--muted);max-width:75ch}
summary{cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}

/* The notice stays at the top of the window, and scrolls inside itself when it is opened on a small one. */
.strip{position:sticky;top:0;z-index:2;background:var(--strip);color:var(--on-strip);font-size:14px}.strip summary{padding:11px 20px;line-height:22px}.strip span{text-decoration:underline;text-underline-offset:3px;white-space:nowrap}
.real{padding:2px 20px 16px;max-height:60dvh;overflow:auto;display:grid;gap:10px}.real p{max-width:80ch}.strip :focus-visible{outline-color:var(--on-strip);outline-offset:-4px}

/* The room the page has, which is less while evidence is open beside it. Main measures its own the same way. */
.page{container:page/inline-size}
.app{display:grid;grid-template:auto 1fr/minmax(0,1fr);min-height:calc(100dvh - 44px);background:var(--paper)}
nav{display:flex;gap:0 8px;padding:0 max(28px,50% - 620px);border-bottom:1px solid var(--rule)}.brand{padding:14px 28px 14px 0;font-weight:700;font-size:22px;line-height:1.3;font-stretch:85%}
nav button{display:grid;grid-template-columns:auto auto;gap:0 10px;place-content:center start;align-items:baseline;padding:9px 14px 7px;border:0;border-bottom:3px solid transparent;background:none;line-height:1.3;text-align:left}nav b{font-weight:600}nav :is(span,em){font-size:14px;font-style:normal;color:var(--muted)}nav em{grid-column:1/-1}
nav [aria-current=true]{border-color:var(--action)}nav [aria-current=true] b{color:var(--action)}nav [aria-current=false]:hover{background:var(--page)}nav :focus-visible{outline-offset:-4px}
main{padding:32px 28px 60px;container-type:inline-size}main>*{max-width:1240px;margin-inline:auto}header{margin-bottom:30px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px 40px}header p{margin-top:4px}h1+.note{margin-top:8px;font-size:16px}
.grid{display:grid;grid-template-columns:minmax(0,1fr);gap:44px 56px}@container (min-width:860px){.grid{grid-template-columns:minmax(0,1fr) 350px;grid-template-rows:auto auto 1fr}.card{grid-area:1/2/4/3}}
.when [role=group]{display:flex}.when button{padding:7px 14px;border:1px solid var(--edge);background:none;font-weight:600;line-height:1.25;text-align:left}.when button:first-child{border-radius:4px 0 0 4px}.when button:last-child{border-radius:0 4px 4px 0}.when button+button{margin-left:-1px}.when small{display:block;margin:0;color:inherit}
.when [aria-pressed=true]{position:relative;background:var(--action-soft);color:var(--action);border-color:var(--action)}.when :disabled{color:var(--muted);border-style:dashed;cursor:not-allowed}.when :focus-visible{position:relative;z-index:1}

.card{border-top:4px solid var(--ink);background:var(--page);padding:20px 22px 24px;align-self:start}.card>div{display:grid;gap:14px}.card h3{margin-bottom:-6px}
.limits li{border-top:1px solid var(--edge);padding:9px 0}.limits li:last-child{padding-bottom:0}.limits b{display:block;font-weight:600;line-height:1.3}.muted{color:var(--muted);font-size:16px}
.ways{display:flex;flex-wrap:wrap;gap:10px}.ways button{padding:10px 18px;border:1px solid var(--edge);border-radius:4px;background:none;font-weight:600}.ways .main{background:var(--action);border-color:var(--action);color:var(--on-action)}.ways button:hover{text-decoration:underline;text-underline-offset:3px}
.orders li{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--rule)}.orders li:last-child{border:0}
.card table{white-space:normal}.card :is(th,td){padding:6px 0 6px 10px;vertical-align:top;line-height:1.25}.card :is(th,td):first-child{padding-left:0}.card td{white-space:nowrap;font-weight:600}.card small{display:block;margin:0}
.activity li{display:grid;grid-template-columns:112px minmax(0,1fr);gap:16px;padding:10px 0;border-bottom:1px solid var(--rule)}.activity b{font-weight:600}.activity :is(time,p){color:var(--muted);font-size:16px}
dt{font-size:16px}small{margin-left:8px;font-size:14px;color:var(--muted);font-weight:400}

/* The store's record beside Razorpay's. What a part means is said under it, and ends where the part does. */
.books{display:grid;gap:22px}.books li{display:grid;grid-template-columns:172px minmax(0,1fr);grid-template-rows:auto 1fr;column-gap:20px;align-items:start}.who{grid-area:1/1;line-height:20px}.sum{grid-area:2/1;line-height:26px}.sum b{font-size:22px;font-weight:600}.sum small{display:inline-block}
.track{grid-area:1/2/3/3;display:flex;height:46px}.track i{height:100%}.track :is(.uncounted,.corrected,.untimed){box-shadow:inset 2px 0 var(--paper)}.track .missing{border-left:0}.why{grid-area:3/2;width:fit-content;min-width:var(--end);margin-top:5px;text-align:right;line-height:1.3}.why span{display:block}.why b{font-weight:600}

/* Money, drawn to scale. Every bar in the chart has the same bottom and the same scale. */
.plot{display:grid;grid-template-columns:38px minmax(0,1fr);margin-top:26px}.axis,.days{position:relative;height:170px}.axis span{position:absolute;right:8px;translate:0 50%;font-size:14px;line-height:1;color:var(--muted);white-space:nowrap}
.days{display:flex}.days hr{position:absolute;left:0;right:0;margin:0;border:0;border-top:1px solid var(--rule)}
.day{flex:1;min-width:0;position:relative;display:flex;justify-content:center;border-radius:4px}.day:hover{background:var(--page)}
.day>span{position:absolute;top:100%;margin-top:6px;font-size:14px;color:var(--muted);white-space:nowrap}.alerted>span{color:var(--ink);font-weight:700}
.tube{position:relative;width:30px;height:100%}.tube i{position:absolute;left:0;right:0;bottom:0}
.counted{background:var(--counted)}.took{background:var(--took)}.uncounted{background:var(--slip)}.untimed{background:repeating-linear-gradient(45deg,var(--slip) 0 5px,transparent 5px 10px)}.corrected{background:repeating-linear-gradient(45deg,var(--counted) 0 3px,var(--paper) 3px 7px)}.missing{border:1.5px dashed var(--muted)}
.tube :is(.uncounted,.corrected){outline:1px solid var(--paper)}.tube .missing{border-block:0}
.tube .before{left:-7px;right:-7px;height:3px;background:var(--ink);translate:0 50%;outline:1.5px solid var(--paper)}
.tube em{position:absolute;left:50%;translate:-50% 0;margin-bottom:5px;padding:0 3px;line-height:1.15;background:var(--paper);font-style:normal;font-weight:600;font-size:16px;white-space:nowrap}.alerted em{font-weight:700;font-size:18px}
.legend{display:flex;flex-wrap:wrap;gap:4px 18px;margin:38px 0 6px;font-size:14px}.legend i{display:inline-block;width:12px;height:12px;margin-right:7px;vertical-align:-1px}.legend .before{height:3px;width:16px;background:var(--ink);vertical-align:4px}
.tip{position:fixed;z-index:1;background:var(--strip);color:var(--on-strip);padding:8px 12px;border-radius:5px;font-size:14px;line-height:1.4;white-space:pre;pointer-events:none}

main summary,.credit a,[data-open],.link{color:var(--action)}main summary{width:max-content;padding:10px 0;font-size:16px;text-decoration:underline;text-underline-offset:3px}main summary:hover{text-decoration-thickness:2px}
.scroll{overflow:auto;max-width:640px}table{border-collapse:collapse;width:100%;font-size:16px;white-space:nowrap}th,td{padding:7px 0 7px 14px;text-align:right;font-weight:400}:is(th,td):first-child{text-align:left;padding-left:0}thead{color:var(--muted)}tbody tr{border-top:1px solid var(--rule)}

/* The tabs keep their height, so that a short one does not move the page under the reader. */
.detail{min-width:0}[role=tablist]{display:flex;gap:0 16px;margin-inline:-6px;border-bottom:1px solid var(--rule);overflow-x:auto}[role=tab]{min-height:44px;padding:6px 6px 3px;border:0;border-bottom:3px solid transparent;background:none;font-size:16px;font-weight:600;white-space:nowrap}[role=tab] small,.filters small{margin-left:3px;color:inherit}
[role=tab][aria-selected=true]{border-color:var(--action);color:var(--action)}[role=tab][aria-selected=false]{color:var(--muted)}[role=tab][aria-selected=false]:hover{color:var(--ink)}[role=tab]:focus-visible{outline-offset:-3px}.panel{min-height:480px;padding-top:12px}
.checks li{padding:12px 0;border-bottom:1px solid var(--rule)}.checks p{margin-top:3px;max-width:75ch}
.cause{padding:14px 0 26px}.cause h3{display:inline}.cause .note{display:inline;margin-left:8px}.cause [data-lead]{margin-top:6px;max-width:38em;font-size:22px;line-height:1.32;font-stretch:94%}
.said{display:grid;grid-template-columns:172px minmax(0,1fr);gap:6px 20px;border-top:1px solid var(--rule);padding:16px 0 18px}.said ul{display:grid;gap:22px}.said li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 20px;align-items:start}
[data-open],.link{min-height:44px;margin:-11px 0;padding:0;border:0;background:none;font-weight:600;text-align:left;text-decoration:underline;text-underline-offset:3px}:is([data-open],.link):hover{text-decoration-thickness:2px}.behind{display:flex;flex-wrap:wrap;gap:0 16px;align-items:center;margin-top:2px}.behind [data-open]{margin:0;font-weight:400}.cause [data-open]{margin:4px 0 0}.behind span{color:var(--muted)}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}.filters button{min-height:44px;padding:4px 14px;border:1px solid var(--edge);border-radius:4px;background:none;font-weight:600}.filters [aria-pressed=true]{background:var(--action);border-color:var(--action);color:var(--on-action)}.none{padding:16px 0}
.tall{max-height:480px;margin-top:10px}.tall thead th{position:sticky;top:0;background:var(--paper)}.tall :is(th,td):last-child{text-align:left;padding-left:20px}.tall td i{display:inline-block;width:12px;height:12px;margin-right:7px;vertical-align:-1px}
.credit{margin-top:40px;color:var(--muted);font-size:16px}.credit a{display:inline-block;padding:11px 0}

/* The evidence, led by the words it stands behind. */
.evidence-panel{font:16px/1.45 Anek,system-ui,sans-serif}.evidence-bar button{border-color:var(--edge);font-weight:600}.evidence-body [data-claim]{color:var(--action)}.evidence-note{color:var(--ink);font-size:14px}.evidence-body h2{font-size:18px}.lead .standing{font-weight:600}.evidence-panel :focus-visible{outline-color:var(--action)}.evidence-panel h2:focus-visible{outline:none}
.evidence-body p{margin:8px 0}.evidence-body ul{padding-left:20px;list-style:disc}.evidence-body dt{font-weight:600}.lead{padding:10px 0 14px;border-bottom:1px solid var(--edge)}.lead h2{font-size:22px;line-height:1.2;margin:0 0 8px}

@container page (max-width:820px){nav{display:grid;grid-template-columns:1fr 1fr;padding:10px 8px 0}.brand{grid-column:1/-1;padding:0 8px 4px}nav button{grid-template-columns:1fr;align-content:start;padding:7px 8px 6px}
main{padding:22px 16px 48px}h1{font-stretch:75%}.grid{gap:36px}.tube{width:clamp(14px,5vw,30px)}.tube .before{left:-4px;right:-4px}}
@media (max-width:820px){.strip summary{padding:8px 16px;line-height:20px}.real{padding-inline:16px}}
@container (max-width:560px){h1{font-size:30px}.said,.said li{grid-template-columns:minmax(0,1fr)}.books li{display:block}.sum{line-height:28px}.track{height:34px;margin-top:4px}.why{min-width:0;text-align:left}}
/* With no room for every date, a marked day keeps its own. */
@container (max-width:460px){.quiet>span{visibility:hidden}table{font-size:14px}:is(th,td){padding-left:8px}thead th{white-space:normal}[role=tablist]{gap:0 6px}[role=tab] small{display:none}}
@container (max-width:340px){.tube em,.alerted em{font-size:14px;font-stretch:75%;padding:0}}
/* Where the reader's own colours replace the page's, what is only a fill keeps one. */
@media (forced-colors:active){.counted,.before{forced-color-adjust:none;background:CanvasText!important;outline-color:Canvas!important}.took,.uncounted,.untimed,.corrected{forced-color-adjust:none}:is(.when,.filters) [aria-pressed=true]{outline:3px solid;outline-offset:-5px}:is([role=tab][aria-selected=false],nav [aria-current=false]){border-color:Canvas}}
`;
