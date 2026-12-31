// How the dashboard looks: the merchant demo's own colours and font (style.mjs), set close enough to see a store at once.
import { PAINT } from './style.mjs';

export const DASHBOARD_STYLE = `${PAINT}
html{scroll-padding:72px 0 16px}
body{margin:0;background:var(--page);color:var(--ink);font:16px/1.4 Anek,system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
h1,h2,p,dl,dd,ul,ol{margin:0;padding:0}ul,ol{list-style:none}button{font:inherit;color:inherit;cursor:pointer}
h1{font-size:34px;line-height:1.05;font-weight:700;font-stretch:82%;letter-spacing:-.01em}h2{font-size:18px;line-height:1.25;font-weight:600}
:focus-visible{outline:3px solid var(--action);outline-offset:2px}:is(h1,h2):focus{outline:none}.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.note{font-size:14.5px;color:var(--muted);max-width:75ch}
summary{cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}

/* The notice stays at the top of the window, and scrolls inside itself when it is opened on a small one. */
.strip{position:sticky;top:0;z-index:2;background:var(--strip);color:var(--on-strip);font-size:14.5px}.strip summary{padding:11px 20px;line-height:22px}.strip span{text-decoration:underline;text-underline-offset:3px;white-space:nowrap}
.real{padding:2px 20px 16px;max-height:60dvh;overflow:auto;display:grid;gap:10px}.real p{max-width:80ch}.strip :focus-visible{outline-color:var(--on-strip);outline-offset:-4px}

/* The room the page has, which is less while evidence is open beside it. Main measures its own the same way. */
.page{container:page/inline-size}
.app{display:grid;grid-template-columns:208px minmax(0,1fr);min-height:calc(100dvh - 44px)}
nav{border-right:1px solid var(--rule);padding:20px 10px}.brand{font-weight:700;font-size:21px;font-stretch:85%;padding:0 12px 16px}
nav button{display:grid;gap:1px;width:100%;text-align:left;margin-bottom:4px;padding:10px 12px;border:0;border-radius:8px;background:none;line-height:1.3}nav b{font-size:17px;font-weight:600}nav em{font-style:normal;color:var(--muted);font-weight:600;font-size:15px}
nav [aria-current=true]{background:var(--action-soft)}nav [aria-current=true] b{color:var(--action)}nav [aria-current=false]:hover{background:var(--rule)}nav :focus-visible{outline-offset:-4px}
main{padding:20px 28px 60px;container-type:inline-size;background:var(--paper)}main>*{max-width:1304px}header{margin-bottom:20px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px 40px}header p{margin-top:4px}
.grid{display:grid;grid-template-columns:minmax(0,1fr);gap:26px 40px}@container (min-width:860px){.grid{grid-template-columns:minmax(0,1fr) 350px;grid-template-rows:auto auto 1fr}.card{grid-area:1/2/4/3}}
.when [role=group]{display:flex}.when button{padding:7px 14px;border:1px solid var(--edge);background:none;font-weight:600;line-height:1.25;text-align:left}.when button:first-child{border-radius:7px 0 0 7px}.when button:last-child{border-radius:0 7px 7px 0}.when button+button{margin-left:-1px}.when small{display:block;margin:0;color:inherit}
.when [aria-pressed=true]{position:relative;background:var(--action-soft);color:var(--action);border-color:var(--action)}.when :disabled{color:var(--muted);border-style:dashed;cursor:not-allowed}.when :focus-visible{position:relative;z-index:1}

.card{border:1px solid var(--rule);box-shadow:0 2px 5px rgb(20 30 60/.06),0 10px 28px rgb(20 30 60/.07);padding:20px;border-radius:10px;align-self:start}.card>div{display:grid;gap:14px}.card h2{font-size:23px;line-height:1.12;font-stretch:88%}
.limits{display:grid;gap:10px}.limits li{border-left:3px solid var(--edge);padding-left:11px}.limits b{display:block;font-weight:600;line-height:1.3}.muted{color:var(--muted);font-size:15px}
.ways{display:flex;flex-wrap:wrap;gap:10px}.ways button{padding:10px 18px;border:1px solid var(--edge);border-radius:7px;background:none;font-weight:600}.ways .main{background:var(--action);border-color:var(--action);color:var(--on-action)}.ways button:hover{text-decoration:underline;text-underline-offset:3px}
.orders li{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--rule)}.orders li:last-child{border:0}
.card table{white-space:normal}.card :is(th,td){padding:6px 0 6px 10px;vertical-align:top;line-height:1.25}.card :is(th,td):first-child{padding-left:0}.card td{white-space:nowrap;font-weight:600}.card small{display:block;margin:0}
.activity li{display:grid;grid-template-columns:112px minmax(0,1fr);gap:16px;padding:10px 0;border-bottom:1px solid var(--rule)}.activity b{font-weight:600}.activity :is(time,p){color:var(--muted);font-size:15px}
dt{font-size:15px}small{margin-left:8px;font-size:14px;color:var(--muted);font-weight:400}

/* The store's record beside Razorpay's. What a part means is said under it, and ends where the part does. */
.books{display:grid;gap:22px}.books li{display:grid;grid-template-columns:172px minmax(0,1fr);grid-template-rows:auto 1fr;column-gap:20px;align-items:start}.who{grid-area:1/1;line-height:20px}.sum{grid-area:2/1;line-height:26px}.sum b{font-size:22px;font-weight:600}.sum small{display:inline-block}
.track{grid-area:1/2/3/3;display:flex;height:46px}.track i{height:100%}.track :is(.uncounted,.corrected,.untimed){box-shadow:inset 2px 0 var(--paper)}.track .missing{border-left:0}.why{grid-area:3/2;width:fit-content;min-width:var(--end);margin-top:5px;text-align:right;line-height:1.3}.why span{display:block}.why b{font-weight:600}

/* Money, drawn to scale. Every bar in the chart has the same bottom and the same scale. */
.plot{display:grid;grid-template-columns:38px minmax(0,1fr);margin-top:34px}.axis,.days{position:relative;height:170px}.axis span{position:absolute;right:8px;translate:0 50%;font-size:13px;line-height:1;color:var(--muted);white-space:nowrap}
.days{display:flex}.days hr{position:absolute;left:0;right:0;margin:0;border:0;border-top:1px solid var(--rule)}
.day{flex:1;min-width:0;position:relative;display:flex;justify-content:center;border-radius:4px}.day:hover{background:var(--page)}
.day>span{position:absolute;top:100%;margin-top:6px;font-size:13.5px;color:var(--muted);white-space:nowrap}.alerted>span{color:var(--ink);font-weight:700}
.tube{position:relative;width:30px;height:100%}.tube i{position:absolute;left:0;right:0;bottom:0}
.counted{background:var(--counted)}.took{background:var(--took)}.uncounted{background:var(--slip)}.untimed{background:repeating-linear-gradient(45deg,var(--slip) 0 5px,transparent 5px 10px)}.corrected{background:repeating-linear-gradient(45deg,var(--counted) 0 3px,var(--action-soft) 3px 7px)}.missing{border:1.5px dashed var(--muted)}
.tube :is(.uncounted,.corrected){outline:1px solid var(--paper)}.tube .missing{border-block:0}.tube .counted:has(+.before){border-radius:3px 3px 0 0}
.tube .before{left:-7px;right:-7px;height:3px;background:var(--ink);translate:0 50%;outline:1.5px solid var(--paper)}
.tube em{position:absolute;left:50%;translate:-50% 0;margin-bottom:5px;padding:0 3px;line-height:1.15;background:var(--paper);font-style:normal;font-weight:600;font-size:15px;white-space:nowrap}.alerted em{font-weight:700;font-size:18px}
.legend{display:flex;flex-wrap:wrap;gap:4px 18px;margin:38px 0 6px;font-size:14.5px}.legend i{display:inline-block;width:12px;height:12px;margin-right:7px;vertical-align:-1px}.legend .before{height:3px;width:16px;background:var(--ink);vertical-align:4px}
.tip{position:fixed;z-index:1;background:var(--strip);color:var(--on-strip);padding:8px 12px;border-radius:5px;font-size:14px;line-height:1.4;white-space:pre;pointer-events:none}

main summary,.credit a,[data-open],.link{color:var(--action)}main summary{width:max-content;padding:10px 0;font-size:15px;text-decoration:underline;text-underline-offset:3px}main summary:hover{text-decoration-thickness:2px}
.scroll{overflow:auto;max-width:640px}table{border-collapse:collapse;width:100%;font-size:15px;white-space:nowrap}th,td{padding:7px 0 7px 14px;text-align:right;font-weight:400}:is(th,td):first-child{text-align:left;padding-left:0}thead{color:var(--muted)}tbody tr{border-top:1px solid var(--rule)}

.standing{display:inline-block;font-size:13.5px;line-height:1.2;padding:3px 8px;border-radius:5px;border:1px solid transparent;font-weight:600;vertical-align:2px}.confirmed{background:var(--action-soft);color:var(--action)}.likely{background:var(--rule)}.unknown{border:1px dashed var(--muted);color:var(--muted)}

/* The tabs keep their height, so that a short one does not move the page under the reader. */
.detail{min-width:0;max-width:760px}[role=tablist]{display:flex;gap:0 10px;border-bottom:1px solid var(--rule);overflow-x:auto}[role=tab]{min-height:44px;padding:6px 8px 3px;border:0;border-bottom:3px solid transparent;background:none;font-size:17px;font-weight:600;white-space:nowrap}[role=tab] small,.filters small{margin-left:3px;color:inherit}
[role=tab][aria-selected=true]{border-color:var(--action);color:var(--action)}[role=tab][aria-selected=false]{color:var(--muted)}[role=tab][aria-selected=false]:hover{color:var(--ink)}[role=tab]:focus-visible{outline-offset:-3px}.panel{min-height:480px;padding-top:12px}
.rows li{padding:12px 0;border-bottom:1px solid var(--rule)}.rows:not(.checks) li{display:grid;grid-template-columns:104px minmax(0,1fr) auto;gap:4px 16px;align-items:start}.rows .standing{justify-self:start}h3{margin:0;font-size:16px;font-weight:600}.checks p{margin-top:3px}
[data-open],.link{min-height:44px;margin:-11px 0;padding:0;border:0;background:none;font-weight:600;text-align:left;text-decoration:underline;text-underline-offset:3px}:is([data-open],.link):hover{text-decoration-thickness:2px}.behind{display:flex;flex-wrap:wrap;gap:0 16px;align-items:center;margin-top:2px}.behind [data-open]{margin:0;font-weight:400}.behind span{color:var(--muted)}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}.filters button{min-height:44px;padding:4px 14px;border:1px solid var(--edge);border-radius:7px;background:none;font-weight:600}.filters [aria-pressed=true]{background:var(--action);border-color:var(--action);color:var(--on-action)}.none{padding:16px 0}
.tall{max-height:480px;margin-top:10px}.tall thead th{position:sticky;top:0;background:var(--paper)}.tall :is(th,td):last-child{text-align:left;padding-left:20px}.tall td i{display:inline-block;width:12px;height:12px;margin-right:7px;vertical-align:-1px}
.credit{margin-top:40px;color:var(--muted);font-size:15px}.credit a{display:inline-block;padding:11px 0}

/* The evidence, led by the words it stands behind. */
.evidence-panel{font:16px/1.45 Anek,system-ui,sans-serif}.evidence-bar button{border-color:var(--edge);font-weight:600}.evidence-body [data-claim]{color:var(--action)}.evidence-note{color:var(--ink)}.evidence-panel :focus-visible{outline-color:var(--action)}.evidence-panel h2:focus-visible{outline:none}
.evidence-body p{margin:8px 0}.evidence-body ul{padding-left:20px;list-style:disc}.evidence-body dt{font-weight:600}.lead{padding:10px 0 14px;border-bottom:1px solid var(--edge)}.lead h2{font-size:22px;line-height:1.2;margin:0 0 8px}

@container page (max-width:820px){.app{grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr}nav{display:grid;grid-template-columns:1fr 1fr;gap:0 6px;padding:12px 6px 4px;border-right:0;border-bottom:1px solid var(--rule)}.brand{grid-column:1/-1;padding:0 10px 8px}nav button{padding:10px;align-content:start}
main{padding:18px 16px 48px}h1{font-size:30px}.tube{width:clamp(14px,5vw,30px)}.tube .before{left:-4px;right:-4px}}
@media (max-width:820px){.strip summary{padding:8px 16px;line-height:20px}.real{padding-inline:16px}}
@container (max-width:560px){.books li{display:block}.sum{line-height:28px}.track{height:34px;margin-top:4px}.why{min-width:0;text-align:left}}
/* With no room for every date, a marked day keeps its own. */
@container (max-width:460px){.day>span{font-size:12.5px}.quiet>span{visibility:hidden}table{font-size:14px}:is(th,td){padding-left:8px}thead th{white-space:normal}[role=tablist]{gap:0 2px}[role=tab] small{display:none}.rows:not(.checks) li{grid-template-columns:minmax(0,1fr)}}
@container (max-width:340px){.tube em,.alerted em{font-size:13px;padding:0}}
/* Where the reader's own colours replace the page's, what is only a fill keeps one. */
@media (forced-colors:active){.counted,.before{forced-color-adjust:none;background:CanvasText!important;outline-color:Canvas!important}.took,.uncounted,.untimed,.corrected{forced-color-adjust:none}:is(.when,.filters) [aria-pressed=true]{outline:3px solid;outline-offset:-5px}[role=tab][aria-selected=false]{border-color:Canvas}nav [aria-current=true]{border-left:6px solid}}
`;
