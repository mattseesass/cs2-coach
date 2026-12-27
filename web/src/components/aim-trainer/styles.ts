// Scoped styles, injected by the component (no host CSS pipeline needed).
// Mirrors cs2dle.net's component language: square controls, 4px cards, inner-frame
// icon boxes, orange 2px band underline, gold-underlined tabs, 11px tracked eyebrows.
// Reads the site's tokens (--bg-2, --green, --orange, --font…) with fallbacks.
export const AIM_TRAINER_CSS = `
.cat-root{
  --c-bg:var(--bg,#0d0d10);--c-bg2:var(--bg-2,#16161b);--c-bg3:var(--bg-3,#18181e);--c-bg4:var(--bg-4,#1d1d24);--c-deep:var(--bg-deep,#0c0c0f);
  --c-line:var(--line,rgba(255,255,255,.06));--c-line2:var(--line-2,rgba(255,255,255,.1));--c-line3:var(--line-3,rgba(255,255,255,.2));
  --c-text:var(--text,#fff);--c-text2:var(--text-2,rgba(255,255,255,.75));--c-text3:var(--text-3,rgba(255,255,255,.58));
  --c-green:var(--green,#2fff00);--c-green-bg:var(--green-bg,rgba(47,255,0,.14));--c-green-line:var(--green-line,rgba(47,255,0,.7));
  --c-gold:var(--gold,#ffc23d);--c-orange:var(--orange,#ff810a);--c-gold-line:var(--gold-line,rgba(255,194,61,.7));
  --c-red:var(--red,#ff5c5c);--c-blue:var(--blue,#7fb2ff);--c-purple:var(--purple,#c86bff);
  --c-font:var(--font,var(--font-chakra-petch,"Chakra Petch"),"Chakra Petch",system-ui,sans-serif);
  display:flex;flex-direction:column;gap:16px;width:100%;color:var(--c-text);font-family:var(--c-font);
  -webkit-font-smoothing:antialiased;
}
.cat-root *,.cat-root *::before,.cat-root *::after{box-sizing:border-box}
/* No visible scrollbars anywhere in the trainer; areas that can overflow still scroll with the wheel. */
.cat-root *{scrollbar-width:none}
.cat-root *::-webkit-scrollbar{display:none;width:0;height:0}
.cat-root button{font-family:inherit}
.cat-root :focus-visible{outline:2px solid var(--c-green);outline-offset:2px}

/* ---------- band (page header) ---------- */
.cat-band{position:relative;overflow:hidden;border-radius:4px;background:var(--c-bg2);border:1px solid var(--c-line)}
.cat-band::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--c-orange)}
.cat-band::before{content:"";position:absolute;left:30%;top:-60%;width:70%;aspect-ratio:2.4/1;border-radius:50%;pointer-events:none;
  background:radial-gradient(closest-side,color-mix(in srgb,var(--accent,var(--c-green)) 10%,transparent),transparent)}
.cat-bandin{position:relative;display:flex;align-items:center;justify-content:space-between;gap:14px 24px;flex-wrap:wrap;padding:18px 20px 16px}
.cat-h1{margin:0;font-size:28px;line-height:1.1;font-weight:700}
.cat-h1 em{font-style:normal;color:var(--accent,var(--c-green))}
.cat-sub{margin:4px 0 0;font-size:14px;line-height:1.45;color:var(--c-text2)}
.cat-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cat-today{position:relative;display:flex;align-items:center;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;
  padding:12px 20px 14px;border-top:1px solid var(--c-line)}
.cat-today-l,.cat-today-r{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cat-eyebrow{font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--c-text3)}

/* ---------- controls ---------- */
.cat-tabs{display:inline-flex;gap:4px;padding:4px;background:rgba(0,0,0,.4);border:1px solid var(--c-line)}
.cat-tab{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border:0;background:transparent;color:var(--c-text3);
  cursor:pointer;font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;white-space:nowrap}
.cat-tab:hover{color:#fff}
.cat-tab[aria-pressed=true]{background:rgba(255,255,255,.1);color:#fff;box-shadow:inset 0 -2px 0 var(--c-gold)}
.cat-chip{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;font-size:12px;border:1px solid var(--c-line2);
  background:rgba(0,0,0,.35);color:#fff;white-space:nowrap}
.cat-chip b{font-size:13px;font-variant-numeric:tabular-nums}
.cat-chip.gold{border-color:var(--c-gold-line);color:var(--c-gold);background:rgba(255,129,10,.14)}
.cat-pip{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 10px;font-size:12px;font-weight:600;white-space:nowrap;
  color:var(--c-text2);border:1px solid var(--c-line2);background:rgba(0,0,0,.3);cursor:pointer}
.cat-pip i{display:block;width:8px;height:8px;background:var(--pc,#fff)}
.cat-pip:hover{color:#fff;border-color:rgba(255,255,255,.4)}
.cat-pip[aria-current=true]{color:#fff;border-color:rgba(255,255,255,.6);background:rgba(255,255,255,.08)}
.cat-pip.done{color:var(--c-green);border-color:var(--c-green-line)}
.cat-iconbox{position:relative;width:40px;height:40px;flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;
  cursor:pointer;background:rgba(255,255,255,.05);color:#fff;transition:background-color .3s,transform .1s}
.cat-iconbox::before{content:"";position:absolute;inset:2px;border:1px solid rgba(255,255,255,.38);pointer-events:none}
.cat-iconbox:hover{background:rgba(255,255,255,.1)}
.cat-iconbox:active{transform:scale(.95)}
.cat-iconbox[aria-pressed=true]{background:var(--c-green-bg)}
.cat-iconbox[aria-pressed=true]::before{border-color:var(--c-green-line)}
.cat-iconbox:disabled{opacity:.4;cursor:default}
.cat-iconbox svg{width:18px;height:18px}
.cat-cta{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;padding:0 24px;border:0;cursor:pointer;white-space:nowrap;
  background:var(--c-gold);color:#111115;font-size:13px;font-weight:700;line-height:1.2;letter-spacing:.14em;text-transform:uppercase;
  box-shadow:0 6px 18px rgba(255,194,61,.22);transition:background-color .2s,box-shadow .3s cubic-bezier(.22,1,.36,1)}
.cat-cta:hover{background:#ffd26b;box-shadow:0 8px 24px rgba(255,194,61,.36)}
.cat-cta svg{width:12px;height:12px;flex:0 0 auto;transition:transform .3s cubic-bezier(.22,1,.36,1)}
.cat-cta:hover svg{transform:translateX(3px)}
.cat-cta:active{transform:scale(.97)}
.cat-cta.lg{min-height:52px;font-size:14px;padding:0 28px}
.cat-cta.block{width:100%}

.cat-cta[disabled]{background:#3a3a42;color:rgba(255,255,255,.5);box-shadow:none;cursor:default}
.cat-ghost{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;white-space:nowrap;
  border:1px solid rgba(255,255,255,.2);transition:border-color .2s,color .2s;background:transparent;color:var(--c-text2);cursor:pointer;font-size:12px;font-weight:600;line-height:1.2;
  letter-spacing:.04em;text-transform:uppercase}
.cat-ghost:hover{border-color:rgba(255,255,255,.45);color:#fff}
.cat-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border:0;cursor:pointer;
  font-size:12px;font-weight:600;line-height:1.2;letter-spacing:.025em;text-transform:uppercase;color:var(--c-green);background:rgba(51,255,0,.1)}
.cat-btn::before{content:"";position:absolute;inset:4px;border:1px solid var(--c-green);pointer-events:none;transition:box-shadow .3s}
.cat-btn:hover{background:rgba(51,255,0,.2)}
.cat-btn:hover::before{box-shadow:0 0 8px rgba(47,255,0,.65),inset 0 0 6px rgba(47,255,0,.35)}
.cat-btnrow{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
.cat-btnrow>:first-child:last-child{grid-column:1/-1}

/* ---------- stage ---------- */
.cat-stage{position:relative;width:100%;aspect-ratio:16/9;min-height:360px;overflow:hidden;background:var(--c-deep);
  border:1px solid rgba(255,255,255,.12);user-select:none;-webkit-user-select:none}
.cat-stage:fullscreen{width:100vw;height:100vh;aspect-ratio:auto;min-height:0;border:0}
.cat-stage:fullscreen .cat-hud{padding:20px}
.cat-stage:fullscreen .cat-overlay{padding-top:72px}
.cat-stage:fullscreen .cat-hudval{font-size:28px}
.cat-fsbar{position:absolute;left:0;right:0;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:8px;
  padding:12px 16px;background:linear-gradient(rgba(12,12,15,.9),rgba(12,12,15,0))}
.cat-canvas{position:absolute;inset:0}
.cat-canvas canvas{cursor:crosshair}
.cat-xhair{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none;z-index:2}
.cat-xhair i{position:absolute;background:var(--xc)}
.cat-xhair.ol i{box-shadow:0 0 0 1px rgba(0,0,0,.7)}

.cat-hud{position:absolute;left:0;right:0;top:0;display:flex;justify-content:center;align-items:flex-start;gap:3px;
  padding:12px;pointer-events:none;z-index:3;font-variant-numeric:tabular-nums}
.cat-hudbox{position:relative;background:rgba(17,17,21,.78);border:1px solid var(--c-line2);padding:5px 14px 6px;min-width:104px;text-align:center}
.cat-hudbox.c{min-width:124px}
.cat-hudbox .cat-eyebrow{font-size:10px}
.cat-hudval{font-size:22px;font-weight:700;line-height:1.15}
.cat-hudval.on{color:var(--c-green)}
.cat-timebar{display:grid;grid-template-columns:repeat(10,1fr);gap:2px;margin-top:5px}
.cat-timebar i{display:block;height:4px;background:rgba(255,255,255,.12)}
.cat-timebar i.on{background:var(--c-green)}
.cat-timebar i.warn{background:var(--c-orange)}

.cat-overlay{position:absolute;inset:0;z-index:4;display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;
  background:radial-gradient(ellipse at center,rgba(12,12,15,.6),rgba(12,12,15,.94))}
.cat-overlay.clear{background:none;pointer-events:none}
/* Menus: a solid dark surface with the guideline's faint dot grid (the 3D scene doesn't show through). */
.cat-overlay.menu{background-color:#0d0d10;
  background-image:radial-gradient(ellipse at 50% 0%,rgba(255,255,255,.035),transparent 60%),radial-gradient(rgba(255,255,255,.075) 1px,transparent 1.3px);
  background-size:100% 100%,22px 22px}
/* Countdown sits near the top, under the HUD, away from the crosshair. */
.cat-overlay.clear .cat-count{position:absolute;left:50%;top:max(96px,15%);transform:translateX(-50%);white-space:nowrap}
.cat-overlay.click{cursor:pointer}
.cat-card{position:relative;width:min(460px,100%);max-height:100%;overflow-y:auto;overflow-x:hidden;background:var(--c-bg2);
  border:1px solid var(--c-line2);border-bottom:2px solid var(--c-orange);border-radius:4px;padding:20px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
.cat-card.center{text-align:center}
.cat-card h3{margin:2px 0 4px;font-size:22px;line-height:1.15;font-weight:700}
.cat-card h3 em{font-style:normal;color:var(--accent,var(--c-green))}
.cat-card p{margin:0 0 14px;font-size:13px;line-height:1.5;color:var(--c-text2)}
.cat-count{display:flex;flex-direction:column;align-items:center;gap:6px}
.cat-count{padding:0;background:none;border:0}
.cat-count b{animation:cat-cdpop .45s cubic-bezier(.34,1.56,.64,1)}
@keyframes cat-cdpop{from{transform:scale(1.35);opacity:.4}to{transform:none;opacity:1}}
.cat-count b{font-size:clamp(36px,6vw,72px);font-weight:700;line-height:1;text-shadow:0 4px 30px rgba(0,0,0,.6)}
.cat-tip{font-size:13px;color:var(--c-text2)}
.cat-count .cat-eyebrow{color:#fff;text-shadow:0 2px 10px rgba(0,0,0,.8)}

/* ---------- menu ---------- */
.cat-menu{width:min(820px,100%);display:flex;flex-direction:column;gap:14px;max-height:100%}
.cat-menuhead{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap}
.cat-menuhead h3{margin:2px 0 0;font-size:20px;font-weight:600}
.cat-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.cat-tiles.four{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:700px){.cat-tiles.four{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cat-tile{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;gap:3px;min-height:150px;padding:10px 12px 14px;
  overflow:hidden;cursor:pointer;color:#fff;border:0;border-radius:4px;background:var(--c-bg2);box-shadow:0 10px 24px rgba(0,0,0,.45);
  transition:transform .3s cubic-bezier(.22,1,.36,1)}
.cat-tile::before{content:"";position:absolute;inset:0;border:1px solid rgba(255,255,255,.08);border-radius:4px;pointer-events:none}
.cat-tile::after{content:"";position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--tc)}
.cat-group .cat-tile{transform:perspective(700px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg));transition:transform .35s cubic-bezier(.34,1.56,.64,1),box-shadow .3s}
.cat-group .cat-tile:hover{transform:perspective(700px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg)) translateY(-3px);transition:transform .12s ease-out,box-shadow .3s}
.cat-tile:hover{transform:translateY(-3px)}
.cat-tile:hover::before{border-color:color-mix(in srgb,var(--tc) 55%,transparent)}
.cat-tile .art{position:relative;flex:1;width:100%;min-height:72px;display:flex;align-items:center;justify-content:center;
  background:radial-gradient(55% 60% at 50% 50%,color-mix(in srgb,var(--tc) 18%,transparent),transparent 75%)}
.cat-tile .art svg{width:min(124px,80%);height:auto}
.cat-stage:fullscreen .cat-tile{min-height:220px}
.cat-stage:fullscreen .cat-tile .art svg{width:min(170px,90%)}
.cat-tile b{font-size:16px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--tc)}
.cat-tile span{font-size:12px;color:var(--c-text3)}
.cat-tile .best{position:absolute;top:10px;right:10px;height:24px;padding:0 8px;font-size:11px}
.cat-tile .badge{position:absolute;top:10px;left:10px;height:24px;padding:0 8px;font-size:11px}

/* ---------- daily ---------- */
.cat-daily{width:min(520px,100%)}
.cat-daily .cat-tile{min-height:180px;cursor:default;margin:10px 0 14px;box-shadow:none}
.cat-daily .cat-tile:hover{transform:none}
.cat-meta{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin-bottom:14px}

/* ---------- stat tiles + bars (shared) ---------- */
.cat-stats{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:12px 0}
.cat-stat{background:rgba(0,0,0,.3);border:1px solid var(--c-line);padding:10px 12px}
.cat-stat .v{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.2}
.cat-levels{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.cat-levels .v{font-size:18px}
.cat-levels small{font-size:12px;color:var(--c-text3);font-weight:600}
.cat-stat.big{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:8px}
.cat-stat.big .v{font-size:36px;color:var(--c-gold)}
.cat-bars{display:flex;align-items:flex-end;gap:2px;height:52px;padding:6px;background:rgba(0,0,0,.3);border:1px solid var(--c-line)}
.cat-bars i{flex:1;min-width:1px;background:var(--accent,var(--c-green));opacity:.85}
.cat-bars i.lo{opacity:.35}
.cat-barlbl{display:flex;justify-content:space-between;margin:4px 0 0}
.cat-done{display:flex;align-items:center;justify-content:center;gap:8px;margin:12px 0 0}

/* ---------- settings ---------- */
.cat-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--c-line)}
.cat-row:first-of-type{border-top:0}
.cat-row label,.cat-row .lbl{font-size:13px;color:var(--c-text2)}
.cat-row small{display:block;font-size:11px;color:var(--c-text3);margin-top:2px}
.cat-input{width:96px;height:36px;background:rgba(0,0,0,.35);color:#fff;border:1px solid var(--c-line2);border-radius:0;padding:0 10px;
  font:600 14px var(--c-font);text-align:right;font-variant-numeric:tabular-nums}
.cat-input:focus{outline:none;border-color:var(--c-gold)}
.cat-range{display:flex;align-items:center;gap:10px}
.cat-range input{width:120px;accent-color:var(--c-green)}
.cat-range output{min-width:24px;text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
.cat-swatches{display:flex;gap:6px}
.cat-swatches button{position:relative;width:22px;height:22px;border:0;cursor:pointer;padding:0}
.cat-swatches button[aria-pressed=true]::after{content:"";position:absolute;inset:-4px;border:1px solid #fff}
.cat-toggle{position:relative;width:44px;height:24px;flex:0 0 auto;padding:0;cursor:pointer;background:rgba(255,255,255,.12);border:1px solid var(--c-line2)}
.cat-toggle::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;background:rgba(255,255,255,.55);transition:left .15s}
.cat-toggle[aria-pressed=true]{background:rgba(47,255,0,.2);border-color:var(--c-green-line)}
.cat-toggle[aria-pressed=true]::after{left:23px;background:var(--c-green)}
.cat-xprev{position:relative;height:84px;margin:4px 0 10px;border:1px solid var(--c-line);
  background:linear-gradient(135deg,#2a2a30,#16161b 60%),#16161b}
.cat-xprev .cat-xhair{z-index:0}
.cat-conv{margin:6px 0 4px;padding:12px;background:rgba(0,0,0,.3);border:1px solid var(--c-line)}
.cat-conv>small,.cat-conv .lbl small{display:block;margin-top:6px;font-size:11px;line-height:1.4;color:var(--c-text3)}
.cat-conv .lbl{font-size:13px;color:var(--c-text2)}
.cat-convrow{display:flex;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap}
.cat-select{width:auto;flex:1 1 150px;min-width:150px;text-align:left;cursor:pointer;appearance:auto}
.cat-select option{background:#16161b;color:#fff}
.cat-convrow .cat-input{flex:0 1 84px;width:84px}
.cat-convarrow{color:var(--c-text3)}
.cat-convout{min-width:52px;font-size:18px;color:var(--c-green);font-variant-numeric:tabular-nums}
.cat-btn.sm{min-height:36px;padding:0 14px}
.cat-btn:disabled{opacity:.4;cursor:default}
.cat-chip.ok{border-color:var(--c-green-line);color:var(--c-green);background:var(--c-green-bg)}
.cat-card.wide{width:min(640px,100%)}
.cat-btnrow.three{grid-template-columns:2fr 1fr 1fr}
.cat-kbd{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;font-size:10px;font-weight:700;
  letter-spacing:.04em;color:var(--c-text2);background:rgba(255,255,255,.06);border:1px solid var(--c-line2);border-bottom-width:2px}
.cat-range-panel{display:flex;flex-direction:column;gap:12px;margin:4px 0 10px}
.cat-rp-sec{display:flex;flex-direction:column;gap:8px}
.cat-rp-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.cat-rp-bots{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cat-rp-count{min-width:40px;text-align:center;font-size:24px;font-variant-numeric:tabular-nums}
.cat-iconbox.sm{width:36px;height:36px;font-size:18px}
.cat-rp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:6px}
.cat-rp-toggle{display:flex;align-items:center;gap:10px;padding:8px 10px;text-align:left;cursor:pointer;color:#fff;
  background:rgba(0,0,0,.3);border:1px solid var(--c-line)}
.cat-rp-toggle:hover{border-color:var(--c-line2)}
.cat-rp-toggle>span:first-child{flex:1;min-width:0}
.cat-rp-toggle b{display:block;font-size:13px;font-weight:600}
.cat-rp-toggle small{display:block;font-size:11px;color:var(--c-text3)}
.cat-rp-toggle[aria-pressed=true]{border-color:var(--c-green-line);background:rgba(47,255,0,.06)}
.cat-rp-toggle[aria-pressed=true] .cat-toggle{background:rgba(47,255,0,.2);border-color:var(--c-green-line)}
.cat-rp-toggle[aria-pressed=true] .cat-toggle::after{left:23px;background:var(--c-green)}
.cat-rp-toggle.static{cursor:default}
.cat-rp-toggle .cat-tabs{padding:2px}
.cat-rp-toggle .cat-tab{min-height:26px}
.cat-rp-keys{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:11px;color:var(--c-text3);padding-top:10px;border-top:1px solid var(--c-line)}
.cat-hudsub{font-size:13px;color:var(--c-text3);font-weight:600}
.cat-feed{position:absolute;top:12px;right:12px;z-index:3;display:flex;flex-direction:column;align-items:flex-end;gap:4px;pointer-events:none}
.cat-feeditem{display:flex;align-items:center;gap:6px;padding:4px 10px;font-size:12px;font-weight:600;background:rgba(17,17,21,.82);
  border:1px solid var(--c-line2);animation:cat-in .15s ease-out}
.cat-feeditem span:first-child{color:var(--c-blue)}
.cat-feeditem svg{width:14px;height:14px;fill:none;stroke:#fff;stroke-width:2}
.cat-feeditem b{font-size:10px;color:#111115;background:var(--c-gold);padding:0 4px}
.cat-feeditem.hs{border-color:var(--c-gold-line)}
.cat-feeditem em{font-style:normal;font-size:10px;color:var(--c-text3)}
.cat-toast{position:absolute;left:50%;bottom:16%;transform:translateX(-50%);z-index:3;padding:6px 14px;font-size:12px;font-weight:700;
  letter-spacing:.06em;text-transform:uppercase;background:rgba(17,17,21,.9);border:1px solid var(--c-green-line);color:var(--c-green);
  pointer-events:none;animation:cat-in .15s ease-out}
@keyframes cat-in{from{opacity:0;transform:translateY(4px)}to{opacity:1}}
.cat-toast{animation:cat-toast .15s ease-out}
@keyframes cat-toast{from{opacity:0;transform:translate(-50%,4px)}to{opacity:1;transform:translate(-50%,0)}}
.cat-settabs{display:flex;margin:4px 0 12px}
.cat-settabs .cat-tab{flex:1;justify-content:center}
.cat-xedit{display:flex;flex-direction:column;gap:6px}
.cat-xprev.big{height:120px;margin:0 0 6px}
.cat-xprev.dark{background:#0c0c0f}
.cat-xprev.light{background:#d8d8dc}
.cat-xprev.scene{background:linear-gradient(180deg,#18181d 0 52%,#1c1c22 52%),#1c1c22}
.cat-xprev-bg{position:absolute;right:6px;bottom:6px;padding:2px}
.cat-xprev-bg .cat-tab{min-height:22px;padding:0 8px;font-size:10px}
.cat-presets{display:flex;flex-wrap:wrap;gap:6px}
.cat-preset{display:inline-flex;align-items:stretch;border:1px solid var(--c-line2);background:rgba(0,0,0,.3)}
.cat-preset>button{display:inline-flex;align-items:center;gap:6px;padding:4px 8px 4px 4px;border:0;background:none;color:var(--c-text2);cursor:pointer;font-size:12px;font-weight:600}
.cat-preset>button:hover{color:#fff}
.cat-preset .del{padding:0 7px;border-left:1px solid var(--c-line);font-size:14px;color:var(--c-text3)}
.cat-preset .del:hover{color:var(--c-red)}
.cat-preset.on{border-color:var(--c-green-line)}
.cat-preset.on>button{color:#fff}
.cat-preset-mini{position:relative;display:block;width:26px;height:26px;background:#18181d;border:1px solid var(--c-line)}
.cat-xrow{display:grid;grid-template-columns:96px 1fr 44px;align-items:center;gap:10px;padding:3px 0}
.cat-xrow label{font-size:13px;color:var(--c-text2)}
.cat-xrow input{width:100%;accent-color:var(--c-green)}
.cat-xrow output{text-align:right;font-size:13px;font-variant-numeric:tabular-nums}
.cat-xgroup{border-top:1px solid var(--c-line);padding:6px 0}
.cat-xgroup-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.cat-colorpick{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 8px 0 4px;border:1px solid var(--c-line2);background:rgba(0,0,0,.35);cursor:pointer;font-size:12px;font-variant-numeric:tabular-nums}
.cat-colorpick input{width:24px;height:24px;padding:0;border:0;background:none;cursor:pointer}
.cat-radar{position:absolute;left:16px;bottom:16px;z-index:3;width:132px;height:132px;border-radius:50%;pointer-events:none;
  background:radial-gradient(circle,rgba(17,17,21,.55) 0 30%,rgba(17,17,21,.8) 31% 100%);border:1px solid var(--c-line2);overflow:hidden}
.cat-radar::before{content:"";position:absolute;inset:33%;border:1px dashed rgba(255,255,255,.12);border-radius:50%}
.cat-radar .fov{position:absolute;left:50%;top:50%;width:0;height:0;border-left:66px solid transparent;border-right:66px solid transparent;
  border-top:66px solid rgba(255,255,255,.05);transform:translate(-50%,-100%)}
.cat-radar .me{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px 0 0 -3px;background:var(--c-green)}
.cat-radar b{position:absolute;width:7px;height:7px;margin:-3.5px 0 0 -3.5px;border-radius:50%;background:var(--c-orange)}
.cat-radar b.near{background:var(--c-red);box-shadow:0 0 8px var(--c-red)}
.cat-lives{position:absolute;left:50%;top:92px;transform:translateX(-50%);z-index:3;display:flex;gap:4px;pointer-events:none}
.cat-lives i{display:block;width:22px;height:6px;background:rgba(255,255,255,.12)}
.cat-lives i.on{background:var(--c-red)}
.cat-stage:fullscreen .cat-lives{top:110px}
.cat-wtab{flex:1;flex-direction:column;justify-content:center;gap:0;min-height:44px;line-height:1.1}
.cat-wtab small{font-size:10px;color:var(--c-text3);font-weight:600}
.cat-speed{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:3;padding:3px 10px;font-size:11px;color:var(--c-text3);
  background:rgba(17,17,21,.75);border:1px solid var(--c-line2);font-variant-numeric:tabular-nums;pointer-events:none}
.cat-speed b{font-size:16px;color:#fff}
.cat-speed.ok{border-color:var(--c-green-line)}
.cat-speed.ok b{color:var(--c-green)}
.cat-acc{position:absolute;left:50%;top:50%;width:34px;height:34px;border-radius:50%;border:2px solid #ff5c5c;z-index:3;pointer-events:none;
  box-shadow:0 0 10px rgba(255,92,92,.45);transition:transform .06s linear,border-color .06s,box-shadow .06s}
.cat-acc.ok{border-color:var(--c-green);box-shadow:0 0 12px rgba(47,255,0,.5)}
.cat-callout{position:absolute;left:50%;top:calc(50% + 46px);transform:translateX(-50%);z-index:3;pointer-events:none;white-space:nowrap;
  padding:3px 10px;font-size:13px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:#ff5c5c;
  background:rgba(17,17,21,.7);border:1px solid rgba(255,92,92,.5);animation:cat-callout 1.4s ease-out forwards}
.cat-callout.ok{color:var(--c-green);border-color:var(--c-green-line)}
@keyframes cat-callout{0%{opacity:0;transform:translate(-50%,4px)}10%{opacity:1;transform:translate(-50%,0)}75%{opacity:1}100%{opacity:0}}
.cat-wcur{display:flex;align-items:baseline;gap:20px;flex-wrap:wrap;padding:14px 0 6px;font-size:12.5px;color:rgba(255,255,255,.5)}
.cat-wcur>b{font-size:20px;font-weight:700;color:#fff;margin-right:auto}
.cat-wcur span b{color:#fff}
.cat-wgrid{display:flex;flex-direction:column;gap:14px;margin-top:10px}
.cat-wcat{display:flex;flex-direction:column;gap:8px}
.cat-wbtns{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px}
.cat-wbtn{display:flex;flex-direction:column;align-items:flex-start;gap:1px;padding:6px 8px;border:1px solid var(--c-line2);background:rgba(0,0,0,.3);
  color:var(--c-text2);cursor:pointer;font-size:12px;font-weight:600;text-align:left;line-height:1.15}
.cat-wbtn small{font-size:10px;color:var(--c-text3);font-variant-numeric:tabular-nums}
.cat-wbtn:hover{color:#fff;border-color:rgba(255,255,255,.4)}
.cat-wbtn[aria-pressed=true]{color:#fff;border-color:var(--c-gold-line);background:rgba(255,194,61,.08);box-shadow:inset 0 -2px 0 var(--c-gold)}
.cat-toggle:disabled{opacity:.35;cursor:default}
.cat-divider{width:1px;height:28px;background:var(--c-line2);margin:0 4px}
.cat-group{display:flex;flex-direction:column;gap:8px}
.cat-grouphead{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.cat-grouphead b{font-size:13px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}
.cat-grouphead span{font-size:12px;color:var(--c-text3)}
.cat-diff{display:flex;align-items:center;gap:10px}
.cat-ammo{position:absolute;right:16px;bottom:40px;z-index:3;display:flex;align-items:baseline;gap:6px;padding:6px 10px;
  background:rgba(8,10,20,.55);box-shadow:inset 0 0 0 1px rgba(127,220,255,.25);color:#e8fbff;pointer-events:none}
.cat-ammo b{font-size:26px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums;color:#bff3ff;text-shadow:0 0 12px rgba(63,198,255,.55)}
.cat-ammo span{font-size:12px;font-weight:600;color:rgba(232,251,255,.6)}
.cat-ammo .cat-kbd{margin-left:4px}
.cat-ammo.low b{color:#ff8fbf;text-shadow:0 0 12px rgba(255,95,200,.6)}
.cat-ammo.rl{align-items:center;gap:10px}
.cat-ammo.rl span{letter-spacing:.12em;text-transform:uppercase;font-size:10.5px;color:#bff3ff}
.cat-ammo.rl>i{display:block;width:90px;height:4px;background:rgba(255,255,255,.12)}
.cat-ammo.rl>i>i{display:block;height:100%;background:linear-gradient(90deg,#3fc6ff,#ff7ae0);box-shadow:0 0 10px rgba(63,198,255,.7)}
.cat-esc{position:absolute;right:12px;bottom:12px;z-index:3;display:flex;align-items:center;gap:6px;font-size:11px;color:var(--c-text3);pointer-events:none}
/* Menus keep one size per screen; content scrolls inside instead of resizing the card. */
.cat-card.cat-settings{width:min(880px,100%);height:min(720px,100%);display:flex;flex-direction:column;padding:0;overflow:hidden}
.cat-sethead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 20px 0}
.cat-settings .cat-settabs{margin:12px 20px 0}
.cat-setbody{flex:1;min-height:0;overflow-y:auto;padding:24px 32px 8px;container-type:inline-size}
/* settings sections: a clear title, a quiet hint, then rows separated by hairlines */
.cat-sec{display:flex;flex-direction:column;margin-bottom:28px}
.cat-sechead{display:flex;align-items:baseline;gap:12px;padding-bottom:10px;margin-bottom:4px;border-bottom:1px solid rgba(255,255,255,.08)}
.cat-sechead b{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#fff}
.cat-sechead span{font-size:12px;color:rgba(255,255,255,.45)}
.cat-sec .cat-row{padding:12px 0;border-top:1px solid rgba(255,255,255,.05)}
.cat-sec .cat-sechead+.cat-row{border-top:0}
.cat-sec .cat-row label,.cat-sec .cat-row .lbl{font-size:13.5px;color:#fff}
.cat-sec .cat-row small{margin-top:3px;font-size:12px;line-height:1.4;color:rgba(255,255,255,.5)}
.cat-sec .cat-row small b{color:#fff}
.cat-sec>.cat-convrow{margin-top:10px}
.cat-keys{display:flex;flex-wrap:wrap;gap:10px 20px;padding-top:16px;font-size:12.5px;color:rgba(255,255,255,.6)}
.cat-xedit{display:grid;grid-template-columns:minmax(0,1fr);gap:0 32px}
.cat-xcol{min-width:0}
@container (min-width:700px){.cat-xedit{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cat-setfoot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;border-top:1px solid var(--c-line);background:var(--c-bg2)}
/* Resume across the top, then the other actions share the row below equally (2 or 3 of them). */
.cat-pausebtns{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}
.cat-pausebtns>:first-child{flex:1 1 100%}
.cat-pausebtns>:not(:first-child){flex:1 1 0;min-width:0}
.cat-card.cat-pause{width:min(560px,100%)}
.cat-card.cat-pause.range{height:min(640px,100%);display:flex;flex-direction:column;overflow:hidden}
.cat-pause-opts{flex:1;min-height:0;overflow-y:auto;margin:14px -6px 0 0;padding:12px 6px 0 0;border-top:1px solid var(--c-line)}
.cat-cardbody{flex:1;min-height:0;overflow-y:auto;margin-right:-6px;padding-right:6px}
.cat-results .cat-btnrow{margin-top:12px;flex:0 0 auto}
.cat-results.cat-daily .cat-tile{flex:1;min-height:0}
.cat-fold{margin-top:14px;border-top:1px solid var(--c-line);padding-top:10px}
.cat-fold summary{cursor:pointer;font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--c-text2);list-style:none;display:flex;align-items:center;gap:8px}
.cat-fold summary::before{content:"+";display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border:1px solid var(--c-line2);font-size:12px}
.cat-fold[open] summary::before{content:"−"}
.cat-fold summary::-webkit-details-marker{display:none}
.cat-group .cat-tile{min-height:124px;padding:8px 12px 12px}
.cat-group .cat-tile .art{min-height:52px}
.cat-group .cat-tile .art svg{width:min(104px,70%)}
.cat-menu{gap:10px}
.cat-stage:fullscreen .cat-group .cat-tile{min-height:190px}
.cat-stage:fullscreen .cat-group .cat-tile .art svg{width:min(150px,85%)}
.cat-warn{margin-top:10px;font-size:12px;color:var(--c-red);text-align:center}
.cat-hint{margin-top:10px;font-size:11px;color:var(--c-text3);text-align:center}

/* stage bar (Daily / Infinite + controls) shows on every menu, windowed or fullscreen */
.cat-stage.bar .cat-overlay{padding-top:68px}
.cat-fsbar .cat-today-l .cat-chip{height:32px}
/* daily strip on the mode picker */
.cat-dstrip{display:flex;align-items:center;gap:14px;padding:10px 12px;background:var(--c-bg2);border:1px solid var(--c-line2);
  border-left:3px solid var(--tc,var(--c-green));border-radius:4px;box-shadow:0 10px 24px rgba(0,0,0,.35)}
.cat-dstrip .art{width:64px;height:40px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;color:var(--tc)}
.cat-dstrip .art svg{width:64px;height:40px}
.cat-dstrip .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.cat-dstrip .txt b{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cat-dstrip .txt em{font-style:normal;color:var(--c-gold);font-variant-numeric:tabular-nums}
.cat-dstrip .time{font-size:12px;color:var(--c-text3);white-space:nowrap}
.cat-dstrip .time b{color:#fff;font-variant-numeric:tabular-nums}
.cat-dstrip.done{border-left-color:var(--c-green)}
.cat-dstrip .cat-cta{min-height:36px;padding:0 18px}
/* friendly dead ends */
.cat-card.cat-help{width:min(480px,100%)}
.cat-helplist{margin:0 0 16px;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.cat-helplist li{position:relative;padding:8px 10px 8px 26px;font-size:12px;line-height:1.45;color:var(--c-text2);background:rgba(0,0,0,.3);border:1px solid var(--c-line)}
.cat-helplist li::before{content:"";position:absolute;left:10px;top:13px;width:6px;height:6px;background:var(--accent,var(--c-green))}
.cat-link.inline{display:inline;margin:0;padding:0;font-size:inherit;letter-spacing:inherit;text-decoration:underline;text-underline-offset:2px}
.cat-btnrow.four{grid-template-columns:1.6fr 1fr 1fr 1fr}
@media (max-width:620px){.cat-dstrip .time{display:none}}
/* ---------- in-run feedback (juice.ts) ---------- */
.cat-juice{position:absolute;inset:0;pointer-events:none;z-index:2}
.cat-streak{position:absolute;left:50%;top:calc(50% + 104px);transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:5px;
  opacity:0;transition:opacity .25s;--sc:#fff}
.cat-streak.on{opacity:.9}
.cat-streak b{font-size:15px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1;color:var(--sc);
  text-shadow:0 0 14px color-mix(in srgb,var(--sc) 45%,transparent),0 1px 3px rgba(0,0,0,.8);transition:color .3s}
.cat-streak .pips{display:flex;gap:3px}
.cat-streak .pips i{width:10px;height:3px;background:rgba(255,255,255,.18);transition:background-color .15s}
.cat-streak .pips i.f{background:var(--sc);box-shadow:0 0 6px color-mix(in srgb,var(--sc) 60%,transparent)}
.cat-streak.bump b{animation:cat-sbump .28s cubic-bezier(.34,1.56,.64,1)}
.cat-streak.set{animation:cat-sset .5s cubic-bezier(.34,1.56,.64,1)}
@keyframes cat-sbump{from{transform:scale(1.3)}to{transform:none}}
@keyframes cat-sset{0%{transform:translateX(-50%) scale(1.35);filter:brightness(1.6)}100%{transform:translateX(-50%) scale(1);filter:none}}
/* ---------- results ----------
   Guideline: bold white numbers, grey labels, gold only for the action and rewards, soft glows, 4px panels,
   square buttons. Layout: one grid where every row pairs two panels of equal height; all panels share the same
   padding and put their label in the same place, so everything lines up. Spacing scale 8 / 16 / 24 / 32. */
.cat-results{cursor:default}
.cat-card.cat-results{width:min(1140px,100%);height:min(860px,100%);padding:0;container-type:size;display:flex;flex-direction:column;overflow:hidden;
  background:#16161b;border:0;border-radius:4px;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.07),inset 0 -3px 0 var(--accent),0 24px 60px rgba(0,0,0,.55)}
.cat-card.cat-results.cat-daily{width:min(520px,100%);height:min(640px,100%);padding:24px;container-type:normal}
.cat-lbl{font-size:10.5px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:rgba(255,255,255,.45)}
.cat-eyebrow.o{font-size:10.5px;font-weight:700;letter-spacing:.2em;color:#ff9a3d}
.cat-link{display:block;margin:8px auto 0;padding:2px 6px;border:0;background:none;cursor:pointer;font-size:11px;font-weight:600;
  letter-spacing:.08em;text-transform:uppercase;color:var(--c-text3)}
.cat-link:hover{color:#fff}
.cat-chip.best i{display:inline-block;width:8px;height:8px;background:var(--tier,#fff);transform:rotate(45deg)}

.cat-reshead{padding:32px 32px 24px}
.cat-reshead h3{margin:8px 0 0;font-size:28px;line-height:1.1;font-weight:700}
.cat-reshead h3 em{font-style:normal;color:var(--accent)}
.cat-resbody{flex:1;min-height:0;overflow-y:auto;padding:0 32px 24px}
.cat-resgrid{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-height:100%;align-content:stretch}
.cat-panel{display:flex;flex-direction:column;min-width:0;padding:20px 24px;border-radius:4px;background:#1c1c22}
.cat-panelhead{display:flex;align-items:baseline;justify-content:space-between;gap:16px;margin-bottom:16px}
.cat-note{padding:12px 16px;border-radius:4px;font-size:12.5px;line-height:1.45;color:rgba(255,255,255,.62);background:rgba(255,255,255,.04)}

/* footer: one gold action, two ghosts */
.cat-resfoot{display:flex;gap:16px;padding:24px 32px 28px;border-top:1px solid rgba(255,255,255,.06)}
.cat-resfoot .cat-cta{position:relative;flex:1.7}
.cat-resfoot .cat-ghost{flex:1}
.cat-primary .key{position:absolute;right:16px;top:50%;transform:translateY(-50%);font-size:11px;font-weight:600;letter-spacing:.06em;
  text-transform:none;color:rgba(17,17,21,.5)}
.cat-ghost.sm{min-height:36px;padding:0 16px;font-size:11px}

/* score panel: number + grade tile */
.cat-hero3{--ns:72px;--gs:120px;flex-direction:row;align-items:stretch;gap:24px}
.cat-hero3 .main{flex:1;min-width:0;display:flex;flex-direction:column}
.cat-hero3.pb.set .main>.cat-lbl{color:var(--c-gold)}
.cat-score{position:relative;line-height:.9;margin:16px 0 12px}
.cat-score .num{position:relative;z-index:1}
.cat-score .num.bump{animation:cat-heatbump .32s cubic-bezier(.34,1.56,.64,1)}
@keyframes cat-heatbump{from{transform:scale(1.08)}to{transform:none}}
.cat-terms{display:flex;flex-wrap:wrap;gap:6px 18px;min-height:18px;margin-bottom:12px}
.cat-terms .t{display:inline-flex;align-items:baseline;gap:6px;opacity:0;transform:translateY(4px);
  transition:opacity .2s,transform .32s cubic-bezier(.34,1.56,.64,1)}
.cat-terms .t.on{opacity:1;transform:none}
.cat-terms .l{font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.4)}
.cat-terms b{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;color:#fff}
.cat-terms .mul b{color:var(--c-gold)}
.cat-score .num{display:inline-block;font-size:calc(var(--ns) * var(--k,1));font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.02em;
  color:var(--heat,#fff);text-shadow:0 0 40px color-mix(in srgb,var(--heat,#fff) 28%,transparent);transform-origin:left 70%;transition:color .25s,text-shadow .25s}
.cat-hero3.slam .num{animation:cat-slam .32s cubic-bezier(.22,1,.36,1)}
@keyframes cat-slam{from{transform:scale(1.1)}to{transform:none}}
.cat-heroline{display:flex;flex-direction:column;gap:6px;margin-top:auto;font-size:13px;line-height:1.35;color:rgba(255,255,255,.5)}
.cat-heroline b{color:#fff;font-weight:700}
.cat-heroline .gold{color:var(--c-gold);font-weight:700}
.cat-grade{flex:0 0 var(--gs);position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;
  border-radius:4px;opacity:0;
  background:radial-gradient(ellipse at 50% 110%,color-mix(in srgb,var(--g) 18%,transparent),transparent 65%),#22222a;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.06),inset 0 -3px 0 var(--g)}
.cat-grade b{font-size:calc(var(--gs) * .56);line-height:1;font-weight:700;font-style:italic;letter-spacing:-.04em;padding-right:.06em;color:var(--g);
  text-shadow:0 0 28px color-mix(in srgb,var(--g) 35%,transparent)}
.cat-grade.on{opacity:1}
.cat-grade.in{animation:cat-gradein .5s cubic-bezier(.34,1.56,.64,1)}
@keyframes cat-gradein{from{opacity:0;transform:scale(1.4)}to{opacity:1;transform:none}}
.cat-grade.g-f b,.cat-grade.g-d b{text-shadow:none}
.cat-grade.g-ss b{background:linear-gradient(100deg,#ff5c8a,#ffc23d,#5ee6d0,#7fb2ff,#c86bff,#ff5c8a);background-size:300% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;text-shadow:none;animation:cat-holo 2.6s linear infinite}
@keyframes cat-holo{to{background-position:300% 0}}

/* stats: one panel split by hairlines; cells use the panel padding so labels line up with every other panel */
.cat-statgrid{display:grid;grid-template-columns:1fr 1fr;padding:0}
.cat-statgrid>div{padding:20px 24px}
.cat-statgrid>div:nth-child(odd):not(.levels){box-shadow:inset -1px 0 0 rgba(255,255,255,.06)}
.cat-statgrid>div:nth-child(n+3){border-top:1px solid rgba(255,255,255,.06)}
.cat-statgrid .v{margin-top:12px;font-size:28px;line-height:1.1;font-weight:700;font-variant-numeric:tabular-nums;color:#fff}
.cat-statgrid .v small{font-size:14px;font-weight:600;color:rgba(255,255,255,.4)}
.cat-statgrid .levels{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.cat-statgrid .levels .v{font-size:22px}

/* rank */
.cat-rank3 .next{font-size:12px;color:rgba(255,255,255,.5);white-space:nowrap}
.cat-rank3 .next b{color:#fff}
.cat-rank3 .row{display:flex;align-items:center;gap:16px}
.cat-rank3 .badge{display:flex;flex:0 0 auto}
.cat-rank3 svg{width:40px;height:44px}
.cat-rank3 .body{flex:1;min-width:0}
.cat-rank3 .name{font-size:20px;line-height:1;font-weight:700;color:var(--tier)}
.cat-rank3 .up{margin-left:10px;font-size:12px;font-weight:600;color:var(--tier);opacity:.85}
.cat-rankbar{height:6px;margin-top:12px;background:rgba(255,255,255,.07)}
.cat-rankbar i{display:block;height:100%;background:var(--tier)}
.cat-tierin{animation:cat-gradein .45s cubic-bezier(.34,1.56,.64,1)}

/* progress + per-second chart: bars fill whatever height the row gives them */
.cat-delta{font-size:12px;font-weight:700;color:rgba(255,255,255,.5);font-variant-numeric:tabular-nums;white-space:nowrap}
.cat-delta.up{color:var(--c-green)}
.cat-hist{position:relative;flex:1;min-height:40px;display:flex;align-items:flex-end;gap:8px}
.cat-hist .avgline{position:absolute;left:0;right:0;height:0;border-top:1px dashed rgba(255,255,255,.35);pointer-events:none}
.cat-hist .avgline em{position:absolute;right:0;bottom:4px;font-style:normal;font-size:11px;font-weight:600;color:rgba(255,255,255,.55);
  background:rgba(28,28,34,.9);padding:0 4px}
.cat-deltas{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.cat-hist i{flex:1;background:rgba(255,255,255,.12)}
.cat-hist i.empty{height:100%;background:none;box-shadow:inset 0 -2px 0 rgba(255,255,255,.06)}
.cat-hist i.now{background:var(--c-gold)}
.cat-histempty{font-size:12.5px;color:rgba(255,255,255,.5)}
.cat-timeline3>div:last-child{flex:1;min-height:48px;display:flex;flex-direction:column}
.cat-timeline3 .cat-bars{flex:1;height:auto;padding:0;background:none;border:0;gap:3px}
.cat-timeline3 .cat-bars i{opacity:.75}
.cat-timeline3 .cat-bars i.lo{opacity:.3}

/* your bracket: rows slide (translateY by their own height) as you pass players */
.cat-boardmove{font-size:12px;color:rgba(255,255,255,.5);white-space:nowrap;font-variant-numeric:tabular-nums}
.cat-boardmove b{color:#fff;font-weight:700}
.cat-boardmove.up,.cat-boardmove.up b{color:var(--c-gold)}
.cat-board{position:relative;flex:1;min-height:calc(var(--n) * 19px);overflow:hidden}
.cat-board .row{position:absolute;left:0;right:0;top:0;height:calc(100% / var(--n));display:flex;align-items:center;gap:12px;padding:0 12px;
  font-size:12.5px;border-radius:3px;transition:transform .3s cubic-bezier(.22,1,.36,1)}
.cat-board .row:not(.you)+.row:not(.you){box-shadow:inset 0 1px 0 rgba(255,255,255,.035)}
.cat-board .rk{width:34px;flex:0 0 auto;font-weight:600;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.38)}
.cat-board .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.66)}
.cat-board .sc{font-weight:600;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.5)}
.cat-board .row.you{z-index:1;background:rgba(255,194,61,.1)}
.cat-board .row.you .rk{color:var(--c-gold)}
.cat-board .row.you .nm,.cat-board .row.you .sc{color:#fff;font-weight:700}
.cat-board .row.you.landed{background:rgba(255,194,61,.14);box-shadow:0 0 28px rgba(255,194,61,.1)}

/* tips + sign-up */
.cat-tips3 p{margin:0;font-size:13px;line-height:1.55;color:rgba(255,255,255,.66)}
.cat-tips3 p+p{margin-top:8px}
.cat-tips3 .cat-forgive{color:rgba(255,255,255,.5)}
.cat-prompt3{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 24px;border-radius:4px;background:rgba(255,194,61,.06)}
.cat-prompt3 b{display:block;font-size:13px;color:#fff}
.cat-prompt3 span{display:block;margin-top:2px;font-size:12px;color:rgba(255,255,255,.55)}
.cat-promptlink{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;margin-top:4px;padding:0;border:0;background:none;cursor:pointer;
  font:inherit;font-size:13px;color:rgba(255,255,255,.6);transition:color .2s}
.cat-promptlink b{color:var(--c-gold);font-weight:700;letter-spacing:.06em;text-transform:uppercase;font-size:12px}
.cat-promptlink svg{width:12px;height:12px;color:var(--c-gold);transition:transform .3s cubic-bezier(.22,1,.36,1)}
.cat-promptlink:hover{color:#fff}
.cat-promptlink:hover svg{transform:translateX(3px)}
.cat-resextra .cat-heroline{flex-direction:row;gap:24px;margin:0}

/* v5: embers behind everything, simpler score card, run + overall rank, livelier bracket, centred colour-coded stats */
/* embers live inside the score card only, behind its text */
.cat-hero3{position:relative;overflow:hidden}
.cat-embers{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}
.cat-hero3>.main,.cat-hero3>.cat-grade{position:relative;z-index:1}
.cat-keyinfo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-top:auto;padding-top:16px;border-top:1px solid rgba(255,255,255,.06)}
.cat-keyinfo>div{display:flex;flex-direction:column;gap:6px;min-width:0}
.cat-keyinfo b{font-size:22px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums;color:#fff;white-space:nowrap}
.cat-keyinfo small{font-size:12px;color:rgba(255,255,255,.5);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cat-hero3{padding:22px 26px;gap:28px}
.cat-hero3 .cat-score{margin:10px 0 18px}
.cat-reshead{display:flex;align-items:flex-end;justify-content:space-between;gap:16px}
.cat-reshead .cat-promptlink{margin:0 0 4px}
.cat-wbtn{padding:10px 12px;min-height:40px;justify-content:center}
/* grade tile: clean — a warm glow rising from the accent line, a soft top sheen, a glowing letter */
.cat-grade{background:
  radial-gradient(130% 75% at 50% 118%,color-mix(in srgb,var(--g) 30%,transparent),transparent 62%),
  linear-gradient(180deg,rgba(255,255,255,.045),transparent 38%),#1e1e25;
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--g) 26%,transparent),inset 0 -3px 0 var(--g),0 0 44px -12px color-mix(in srgb,var(--g) 50%,transparent);overflow:hidden}
.cat-grade b{text-shadow:0 0 22px color-mix(in srgb,var(--g) 55%,transparent),0 0 64px color-mix(in srgb,var(--g) 25%,transparent)}
.cat-grade::after{content:"";position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(115deg,transparent 35%,rgba(255,255,255,.1) 50%,transparent 65%);transform:translateX(-120%)}
.cat-grade.in::after{animation:cat-gsheen 1.1s .25s ease-out forwards}
@keyframes cat-gsheen{to{transform:translateX(120%)}}
/* rank: This run VS Overall, mirrored, each side tinted from its outer edge */
.cat-rank4{padding:0;overflow:hidden}
.cat-vs{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:stretch;flex:1}
.cat-vs .side{display:flex;align-items:center;gap:14px;padding:12px 20px;opacity:.25;transition:opacity .3s;
  background:linear-gradient(90deg,color-mix(in srgb,var(--tier) 10%,transparent),transparent 75%)}
.cat-vs .side.right{justify-content:flex-end;text-align:right;background:linear-gradient(270deg,color-mix(in srgb,var(--tier) 10%,transparent),transparent 75%)}
.cat-vs .side.on{opacity:1}
.cat-vs .side.in svg{animation:cat-gradein .45s cubic-bezier(.34,1.56,.64,1)}
.cat-vs svg{width:40px;height:44px;flex:0 0 auto;filter:drop-shadow(0 0 10px color-mix(in srgb,var(--tier) 35%,transparent))}
.cat-vs small{display:block;font-size:10.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.45)}
.cat-vs b{display:block;margin-top:4px;font-size:20px;font-weight:700;line-height:1.05;color:var(--tier)}
.cat-vs em{display:block;margin-top:3px;font-style:normal;font-size:11.5px;font-weight:600;color:var(--c-green)}
.cat-vs em.down{color:#ff6b6b}
.cat-vs em.flat{color:rgba(255,255,255,.4);font-weight:500}
.cat-vs .mid{align-self:center;display:flex;align-items:center;justify-content:center;width:34px;height:34px;margin:0 -2px;
  font-size:11px;font-weight:700;letter-spacing:.06em;color:rgba(255,255,255,.55);background:#16161b;border-radius:50%;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.1)}
/* bracket: rows slide in, passed rows flash, your row shimmers while climbing */
.cat-board .row.enter{animation:cat-rowin .4s cubic-bezier(.22,1,.36,1) both;animation-delay:calc(var(--d,0ms) + var(--ri,0) * 35ms)}
@keyframes cat-rowin{from{opacity:0}}
.cat-board .row.passed{background:rgba(255,77,77,.1)}
.cat-board .row.passed .nm{color:rgba(255,255,255,.4);text-decoration:line-through;text-decoration-color:rgba(255,77,77,.6)}
.cat-board .row.you.climbing{background:linear-gradient(90deg,rgba(255,194,61,.08),rgba(255,194,61,.24),rgba(255,194,61,.08));background-size:200% 100%;animation:cat-climb .6s linear infinite}
@keyframes cat-climb{to{background-position:-200% 0}}
.cat-board .row.you.landed{animation:cat-landed .5s cubic-bezier(.34,1.56,.64,1)}
@keyframes cat-landed{0%{filter:brightness(1.8)}100%{filter:none}}
.cat-results.still .cat-board .row,.cat-results.skip .cat-board .row{animation:none}
/* stats: centred, colour-coded */
.cat-statgrid>div{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.cat-statgrid .v{text-shadow:0 0 22px color-mix(in srgb,currentColor 25%,transparent)}
.cat-statgrid .levels{text-align:center}

.cat-tipline{margin:12px 0 0;font-size:12.5px;line-height:1.45;color:rgba(255,255,255,.62);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.cat-tipline .cat-lbl{margin-right:6px}
/* Auto-fit: if the content would overflow the window, tighten in two steps instead of ever scrolling. */
.cat-results.tight .cat-reshead{padding:18px 26px 12px}
.cat-results.tight .cat-reshead h3{font-size:22px}
.cat-results.tight .cat-resbody{padding:0 26px 14px}
.cat-results.tight .cat-resgrid{gap:10px}
.cat-results.tight .cat-panel,.cat-results.tight .cat-statgrid>div{padding:14px 18px}
.cat-results.tight .cat-statgrid{padding:0}
.cat-results.tight .cat-panelhead{margin-bottom:10px}
.cat-results.tight .cat-hero3{--ns:72px;--gs:112px;padding:16px 20px}
.cat-results.tight .cat-hero3 .cat-score{margin:6px 0 12px}
.cat-results.tight .cat-keyinfo{padding-top:12px}
.cat-results.tight .cat-keyinfo b{font-size:19px}
.cat-results.tight .cat-statgrid .v{font-size:22px;margin-top:6px}
.cat-results.tight .cat-vs .side{padding:10px 16px}
.cat-results.tight .cat-board{min-height:calc(var(--n) * 16px)}
.cat-results.tight .cat-board .row{font-size:12px}
.cat-results.tight .cat-hist{min-height:28px}
.cat-results.tight .cat-resfoot{padding:14px 26px 16px}
.cat-results.tight .cat-resfoot .cat-cta,.cat-results.tight .cat-resfoot .cat-ghost{min-height:40px}
.cat-results.t2 .cat-hero3{--ns:58px;--gs:92px}
.cat-results.t2 .cat-panel,.cat-results.t2 .cat-statgrid>div{padding:10px 14px}
.cat-results.t2 .cat-statgrid .v{font-size:19px}
.cat-results.t2 .cat-board{min-height:calc(var(--n) * 14px)}
.cat-results.t2 .cat-tipline{display:none}

/* reveal motion: small and quick */
.cat-rv{opacity:0;animation:cat-rv .4s cubic-bezier(.22,1,.36,1) forwards;animation-delay:var(--d,0ms)}
@keyframes cat-rv{0%{opacity:0;transform:translateY(10px) scale(.97)}60%{opacity:1;transform:translateY(-2px) scale(1.012)}100%{opacity:1;transform:none}}
.cat-results.enter{animation:cat-enter .36s cubic-bezier(.22,1,.36,1) both}
@keyframes cat-enter{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:none}}
.cat-results .cat-hist i{transform-origin:bottom;animation:cat-grow .4s cubic-bezier(.22,1,.36,1) both;animation-delay:calc(var(--d,0ms) + var(--i,0) * 45ms)}
.cat-results .cat-bars i{transform-origin:bottom;animation:cat-grow .3s ease-out both;animation-delay:calc(var(--d,0ms) + var(--i,0) * 12ms)}
@keyframes cat-grow{from{transform:scaleY(0)}}
.cat-results.still .cat-rv,.cat-results.skip .cat-rv{animation:none;opacity:1}
.cat-results.still .cat-hist i,.cat-results.skip .cat-hist i,.cat-results.still .cat-bars i,.cat-results.skip .cat-bars i{animation:none}

/* wide: two equal columns, rows paired */
@container (min-width:820px){
  .cat-resgrid{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-areas:var(--areas)}
  .ga-note{grid-area:note}.ga-hero{grid-area:hero}.ga-stats{grid-area:stats}.ga-rank{grid-area:rank}
  .ga-prog{grid-area:prog}.ga-tips{grid-area:tips}.ga-board{grid-area:board}.ga-extra{grid-area:extra}
  .cat-hero3{--ns:88px;--gs:136px}
}
@container (min-width:1000px) and (min-height:760px){
  .cat-hero3{--ns:104px;--gs:152px}
  .cat-statgrid .v{font-size:32px}
}
/* medium-height windows (e.g. 900px screens): same layout, a little less padding */
@container (max-height:760px) and (min-height:621px){
  .cat-reshead{padding:24px 32px 16px}
  .cat-resgrid{gap:12px}
  .cat-panel,.cat-statgrid>div{padding:16px 20px}
  .cat-statgrid{padding:0}
  .cat-panelhead{margin-bottom:12px}
  .cat-score{margin:12px 0}
  .cat-resfoot{padding:16px 32px 20px}
}
/* short windows (the in-page stage): same grid, tighter */
@container (max-height:620px){
  .cat-reshead{padding:20px 24px 16px}
  .cat-reshead h3{font-size:22px}
  .cat-resbody{padding:0 24px 16px}
  .cat-resgrid{gap:10px}
  .cat-panel,.cat-statgrid>div{padding:12px 16px}
  .cat-statgrid{padding:0}
  .cat-panelhead{margin-bottom:8px}
  .cat-hero3{--ns:52px;--gs:88px;gap:16px}
  .cat-score{margin:8px 0}
  .cat-statgrid .v{font-size:20px;margin-top:6px}
  .cat-hist{min-height:26px}
  .cat-timeline3>div:last-child{min-height:30px}
  .cat-board{min-height:calc(var(--n) * 17px)}
  .cat-board .row{font-size:12px}
  .cat-resfoot{padding:12px 24px 16px;gap:10px}
  .cat-resfoot .cat-cta,.cat-resfoot .cat-ghost{min-height:38px}
  .cat-primary .key{display:none}
}

/* ---------- Gauntlet ---------- */
.cat-gtile{position:relative;display:flex;align-items:center;gap:20px;width:100%;padding:16px 22px;border:0;border-radius:4px;cursor:pointer;text-align:left;color:#fff;
  font:inherit;background:radial-gradient(ellipse at 15% 50%,rgba(255,194,61,.08),transparent 60%),#121216;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.07),inset 0 -3px 0 var(--c-gold),0 0 34px rgba(255,194,61,.12);
  transform:perspective(900px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg));transition:transform .35s cubic-bezier(.34,1.56,.64,1),box-shadow .3s}
.cat-gtile:hover{box-shadow:inset 0 0 0 1px rgba(255,255,255,.1),inset 0 -3px 0 var(--c-gold),0 0 44px rgba(255,194,61,.22);transition:transform .12s ease-out,box-shadow .3s}
.cat-gtile .art svg{display:block;width:120px;height:64px}
.cat-gtile .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.cat-gtile .txt b{font-size:20px;font-weight:700}
.cat-gtile .txt>span:last-child{font-size:12.5px;color:rgba(255,255,255,.62)}
.cat-gtile .side{display:flex;align-items:center;gap:16px;white-space:nowrap}
.cat-gtile .best{font-size:12px;color:rgba(255,255,255,.5)}
.cat-gtile .best b{color:#fff}
.cat-gtile .cat-cta.play{min-height:36px;padding:0 20px;pointer-events:none}
.cat-gtile:disabled{opacity:.5;cursor:default}
/* Gauntlet cards size to their content (no dead space); they scroll invisibly only if a window is very short. */
.cat-card.cat-gauntlet{--accent:var(--c-gold);width:min(820px,100%);height:auto;max-height:100%;container-type:inline-size}
.cat-gbody{display:flex;flex-direction:column;gap:20px;flex:0 1 auto;padding-bottom:28px}
.cat-grules{margin:0;font-size:13px;line-height:1.55;color:rgba(255,255,255,.66)}
.cat-gbest{margin-top:auto}
.cat-lbl b{color:#fff;font-weight:700;letter-spacing:.06em}
.cat-lbl.gold{color:var(--c-gold)}
/* stage track: 8 stages × 3 rounds */
.cat-gtrack{display:grid;grid-template-columns:repeat(8,1fr);gap:8px}
.cat-gtrack .stage{display:flex;flex-direction:column;gap:6px}
.cat-gtrack .segs{display:flex;gap:3px}
.cat-gtrack i{flex:1;height:7px;background:rgba(255,194,61,.14)}
.cat-gtrack i.boss{flex:1.5;background:rgba(255,77,77,.16)}
.cat-gtrack i.pass{background:var(--c-gold)}
.cat-gtrack i.fail{background:#ff4d4d}
.cat-gtrack i.now{background:#fff;animation:cat-nextseg 1.3s ease-in-out infinite}
@keyframes cat-nextseg{50%{opacity:.35}}
.cat-gtrack span{font-size:10.5px;font-weight:700;color:rgba(255,255,255,.4);letter-spacing:.1em}
/* score vs target */
.cat-gscore{--ns:72px}
.cat-gscore .num{color:#fff}
.cat-gscore.over .num{color:var(--c-gold);text-shadow:0 0 40px rgba(255,194,61,.3)}
.cat-gscore.fail .num{color:#ff6b6b}
.cat-gbar{position:relative;height:10px;background:rgba(255,255,255,.07)}
.cat-gbar i{display:block;height:100%;background:rgba(255,255,255,.55);transition:background-color .2s}
.cat-gscore.over .cat-gbar i{background:var(--c-gold);box-shadow:0 0 18px rgba(255,194,61,.45)}
.cat-gscore.fail .cat-gbar i{background:#ff4d4d}
.cat-gbar .mark{display:none}
.cat-gstatus{margin-top:12px;font-size:13px;font-weight:700}
.cat-gstatus .pass{color:var(--c-green)}
.cat-gstatus .fail{color:#ff6b6b}
/* next round */
.cat-gnext{flex-direction:row;align-items:center;gap:20px}
.cat-gnext .art{width:84px;flex:0 0 auto;color:var(--tc)}
.cat-gnext .art svg{display:block;width:84px;height:56px}
.cat-gnext .body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.cat-gnext .body b{font-size:17px;font-weight:700;color:var(--tc)}
.cat-gnext .body b em{font-style:normal;color:#ff6b6b}
.cat-gnext .body>span{font-size:12.5px;color:rgba(255,255,255,.55)}
.cat-gnext .target{text-align:right}
.cat-gnext .target b{display:block;margin-top:6px;font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}
/* run map */
.cat-gmap .grid{display:grid;grid-template-columns:repeat(8,1fr);gap:6px}
.cat-gmap .col{display:flex;flex-direction:column;gap:4px}
.cat-gmap .cell{height:30px;display:flex;align-items:center;padding:0 6px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:10px;font-weight:600;
  color:rgba(255,255,255,.7);background:rgba(255,255,255,.03);border-radius:2px}
.cat-gmap .cell.pass{background:color-mix(in srgb,var(--tc) 16%,transparent);box-shadow:inset 2px 0 0 var(--tc)}
.cat-gmap .cell.fail{background:rgba(255,77,77,.16);box-shadow:inset 2px 0 0 #ff4d4d;color:#ff9a9a}
.cat-gmap .col>span{margin-top:2px;font-size:10px;font-weight:700;letter-spacing:.08em;color:rgba(255,255,255,.4);text-align:center}
@media (max-width:620px){.cat-gtile .art{display:none}}

@media (prefers-reduced-motion:reduce){.cat-streak.bump{animation:none}}
@media (prefers-reduced-motion:reduce){.cat-rv,.cat-grade.in,.cat-tierin,.cat-hero3.slam .num,.cat-results.enter{animation:none!important;opacity:1}}


@media (max-width:760px){
  .cat-bandin{padding:14px 14px 12px;gap:12px}.cat-today{padding:10px 14px 12px}
  .cat-h1{font-size:22px}.cat-sub{font-size:13px}
  .cat-hudval{font-size:17px}.cat-hudbox{min-width:72px;padding:4px 8px}.cat-hudbox.c{min-width:90px}
  .cat-card{padding:14px}  .cat-stage{min-height:300px}
  .cat-tile{min-height:150px}.cat-tile .art{min-height:70px}
}
`;
