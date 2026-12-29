import { formatUnits, isAddress, parseUnits } from 'viem';
import * as chain from './chain.js';
import './style.css';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const num = (v, d) => { const n = Number(formatUnits(v, d)); return n === 0 ? '0' : n < 0.0001 ? n.toExponential(2) : n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : 2 }); };
const oops = (e) => (e?.code === 4001 || /rejected|denied/i.test(e?.message ?? '') ? 'Cancelled in your wallet.' : (e?.shortMessage || e?.message || 'Something went wrong.').slice(0, 220));
let toastTimer;
const toast = (t, keep) => { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastTimer); if (!keep) toastTimer = setTimeout(() => el.classList.remove('on'), 6000); };

/* The simit: a bonding curve drawn as a ring that bakes as it fills. Seeds come from the token address. */
function simit(bps, seed = '0x5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed') {
  const r = 38, c = 2 * Math.PI * r, p = Math.min(1, bps / 10000);
  let seeds = '';
  for (let i = 0; i < 26; i++) {
    const h = parseInt(seed.slice(2 + i, 6 + i), 16) || 1;
    const a = (i / 26) * 2 * Math.PI - Math.PI / 2 + ((h % 7) - 3) * 0.02;
    const rr = r + ((h >> 4) % 13) - 6;
    seeds += `<ellipse cx="${(50 + rr * Math.cos(a)).toFixed(1)}" cy="${(50 + rr * Math.sin(a)).toFixed(1)}" rx="1.9" ry="1" transform="rotate(${h % 180} ${(50 + rr * Math.cos(a)).toFixed(1)} ${(50 + rr * Math.sin(a)).toFixed(1)})" class="${i / 26 < p ? 'seed' : 'seed raw'}"/>`;
  }
  return `<svg class="simit" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="${r}" class="dough"/><circle cx="50" cy="50" r="${r}" class="crust" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 50 50)"/>${seeds}</svg>`;
}
$('#logo').innerHTML = simit(10000);

/* ---------- home ---------- */
let homeRun = 0;
async function home() {
  const run = ++homeRun;
  app.innerHTML = `
  <section class="hero">
    <div><h1>Bake a token.<br>Fill the ring.</h1>
    <p>Every token starts as raw dough on a bonding curve. Each buy bakes the ring a little more, and a full ring graduates into an Ammora pool.</p></div>
    <form id="create" class="card">
      <h2>New token</h2>
      <label>Name<input name="name" maxlength="32" required placeholder="Sesame Coin" autocomplete="off"></label>
      <label>Symbol<input name="symbol" maxlength="10" required pattern="[A-Za-z0-9]+" title="Letters and numbers only" placeholder="SESAME" autocomplete="off"></label>
      <label>Description<textarea name="description" maxlength="200" rows="2" placeholder="Optional"></textarea></label>
      <div id="preview"></div>
      <button class="btn">Preview launch</button>
    </form>
  </section>
  <section><div class="row"><h2>Fresh from the oven</h2>
    <form id="find"><input name="q" placeholder="Open a curve address (0x…)" aria-label="Curve address" autocomplete="off"><button class="btn small ghost">Open</button></form></div>
    <div id="list" class="grid"><p class="muted">Loading launches from GIWA Sepolia…</p></div></section>`;
  $('#find').onsubmit = (e) => { e.preventDefault(); const q = e.target.q.value.trim(); isAddress(q) ? (location.hash = `#/${q}`) : toast('That is not a valid address.'); };
  setupCreate();
  try {
    const items = await chain.recentLaunches();
    if (run !== homeRun || !$('#list')) return;
    if (!items.length) { $('#list').innerHTML = '<p class="muted">No recent launches found. Bake the first one.</p>'; return; }
    $('#list').innerHTML = items.map((l) => `<a class="card token" href="#/${l.curve}" data-c="${l.curve}">${simit(0, l.token)}<div><strong>${short(l.token)}</strong><span class="muted">by ${short(l.creator)}</span><span class="pct"></span></div></a>`).join('');
    await Promise.all(items.map(async (l) => {
      const el = $(`[data-c="${l.curve}"]`);
      const [info, prog] = await Promise.allSettled([chain.tokenInfo(l.token), chain.progress(l.curve)]);
      if (!el?.isConnected) return;
      if (info.value) $('strong', el).textContent = `${info.value.name} (${info.value.symbol})`;
      if (prog.value) {
        $('.simit', el).outerHTML = simit(prog.value.progressBps, l.token);
        $('.pct', el).textContent = prog.value.migrated ? 'Graduated' : prog.value.ready ? 'Ready to graduate' : `${(prog.value.progressBps / 100).toFixed(1)}% baked`;
      }
    }));
  } catch (e) {
    if (run === homeRun && $('#list')) { $('#list').innerHTML = `<div class="muted">Could not load launches: ${esc(oops(e))} <button class="btn small ghost" id="retry">Try again</button></div>`; $('#retry').onclick = home; }
  }
}

function setupCreate() {
  const form = $('#create'), btn = $('button', form), box = $('#preview');
  let ready = false;
  form.oninput = () => { ready = false; box.innerHTML = ''; btn.textContent = 'Preview launch'; };
  form.onsubmit = (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form)); d.name = d.name.trim(); d.symbol = d.symbol.trim().toUpperCase(); d.description = d.description.trim();
    if (!d.name) return toast('Give your token a name.');
    busy(btn, async () => {
      if (!ready) {
        const c = await chain.launchConfig();
        box.innerHTML = `<dl><dt>Token</dt><dd>${esc(d.name)} (${esc(d.symbol)})</dd><dt>Supply</dt><dd>${num(c.totalSupply, c.tokenDecimals)}</dd><dt>Trade fee at launch</dt><dd>${c.cliffFeeBps / 100}%</dd><dt>Graduates at</dt><dd>${num(c.migrationQuoteThreshold, 18)} WETH</dd><dt>Creation fee</dt><dd>${num(c.poolCreationFee, 18)} ETH + gas</dd></dl>`;
        ready = true; return 'Launch token';
      }
      if (!chain.user()) await doConnect();
      const made = await chain.createToken(d, (t) => toast(t, true));
      toast(`${d.symbol} is live.`); location.hash = `#/${made.curve}`;
    });
  };
}

/* ---------- token page ---------- */
let pageRun = 0;
async function tokenPage(curve) {
  const run = ++pageRun; homeRun++;
  app.innerHTML = '<p class="muted pad">Loading curve…</p>';
  let d;
  try { d = await chain.loadCurve(curve, chain.user()); } catch (e) {
    if (run === pageRun) { app.innerHTML = `<div class="pad"><p>Could not open this curve: ${esc(oops(e))}</p><button class="btn" id="retry">Try again</button> <a href="#">Back to launches</a></div>`; $('#retry').onclick = () => tokenPage(curve); }
    return;
  }
  if (run !== pageRun) return;
  const { state, prog, info, balances } = d;
  const pct = (prog.progressBps / 100).toFixed(1);
  const label = prog.migrated ? 'Graduated' : prog.ready ? 'Fully baked' : `${pct}% baked`;
  app.innerHTML = `<a href="#" class="back">All launches</a>
  <section class="detail"><div class="ring">${simit(prog.progressBps, state.baseToken)}<div class="mid"><b>${label}</b><span>${num(state.quoteReserve, 18)} / ${num(state.migrationQuoteThreshold, 18)} WETH</span></div></div>
  <div><h1>${esc(info.name)}</h1><p class="sym">${esc(info.symbol)}</p>
    <p class="links"><a target="_blank" rel="noopener" href="${chain.EXPLORER}/address/${state.baseToken}">Token ${short(state.baseToken)}</a><a target="_blank" rel="noopener" href="${chain.EXPLORER}/address/${curve}">Curve ${short(curve)}</a></p>
    <div class="card" id="panel"></div></div></section>`;
  const panel = $('#panel');
  if (prog.migrated) { panel.innerHTML = `<h2>Out of the oven</h2><p>This token graduated and now trades in an Ammora pool.</p><a class="btn" target="_blank" rel="noopener" href="${chain.EXPLORER}/address/${state.canonicalPool}">View the pool</a>`; return; }
  if (prog.ready) {
    panel.innerHTML = `<h2>Ready to graduate</h2><p>The ring is full. Anyone can move the liquidity into its Ammora pool. You only pay gas.</p><button class="btn">Graduate</button>`;
    $('button', panel).onclick = (e) => busy(e.target, async () => { if (!chain.user()) await doConnect(); await chain.graduate(curve, (t) => toast(t, true)); toast('Graduated.'); tokenPage(curve); });
    return;
  }
  if (state.status !== 1) { panel.innerHTML = '<p>This curve is not open for trading yet.</p>'; return; }
  let sell = false;
  const draw = () => {
    const dec = sell ? info.decimals : 18, unit = sell ? esc(info.symbol) : 'ETH';
    panel.innerHTML = `<div class="tabs"><button type="button" aria-pressed="${!sell}">Buy</button><button type="button" aria-pressed="${sell}">Sell</button></div>
      <form><label>You pay (${unit})<input name="amount" inputmode="decimal" required placeholder="${sell ? '1000' : '0.001'}" autocomplete="off"></label>
      ${balances ? `<p class="muted">Balance: ${sell ? `${num(balances[2], dec)} ${unit}` : `${num(balances[0], 18)} ETH, ${num(balances[1], 18)} WETH`}${sell ? ' <button type="button" class="max">Sell all</button>' : ''}</p>` : ''}
      <div class="quote"></div><button class="btn go">Preview ${sell ? 'sell' : 'buy'}</button></form>`;
    const [b, s] = panel.querySelectorAll('.tabs button'); b.onclick = () => { sell = false; draw(); }; s.onclick = () => { sell = true; draw(); };
    const form = $('form', panel), go = $('.go', panel), box = $('.quote', panel);
    let q = null, amount = 0n;
    const reset = () => { q = null; box.innerHTML = ''; go.textContent = `Preview ${sell ? 'sell' : 'buy'}`; };
    form.oninput = reset;
    const max = $('.max', panel); if (max) max.onclick = () => { form.amount.value = formatUnits(balances[2], dec); reset(); };
    form.onsubmit = (e) => {
      e.preventDefault();
      busy(go, async () => {
        if (!q) {
          const v = form.amount.value.trim().replace(',', '.');
          if (!/^\d*\.?\d+$/.test(v)) throw new Error('Enter an amount, for example 0.001.');
          amount = parseUnits(v, dec); if (amount === 0n) throw new Error('Enter an amount above zero.');
          const fresh = await chain.quote(curve, amount, sell);
          if (!form.isConnected) return;
          const outDec = sell ? 18 : info.decimals, outUnit = sell ? 'WETH' : esc(info.symbol);
          box.innerHTML = `<dl><dt>You get about</dt><dd>${num(fresh.amountOut, outDec)} ${outUnit}</dd><dt>At least</dt><dd>${num(fresh.minOut, outDec)} ${outUnit}</dd><dt>Trade fee</dt><dd>${(state.currentFeeBps + state.currentDynamicFeeBps) / 100}%</dd></dl>${fresh.fill.kind === 'graduation-boundary' ? `<p>This buy fills the ring. About ${num(fresh.amountLeft, 18)} WETH comes back to you.</p>` : ''}<p class="muted">${sell ? 'Your wallet may ask twice: approve, then sell.' : 'Your wallet may ask up to three times: wrap ETH, approve, then buy.'}</p>`;
          q = fresh; return `Confirm ${sell ? 'sell' : 'buy'}`;
        }
        if (!chain.user()) await doConnect();
        await chain.trade(curve, amount, sell, (q.minOut * 98n) / 100n, (t) => toast(t, true));
        toast(sell ? 'Sold.' : 'Bought.'); tokenPage(curve);
      });
    };
  };
  draw();
}

/* ---------- shell ---------- */
async function busy(btn, fn) {
  if (btn.disabled) return;
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Working…';
  let next; try { next = await fn(); } catch (e) { toast(oops(e)); }
  btn.disabled = false; btn.textContent = next ?? old;
}
const paint = () => { $('#connect').textContent = chain.user() ? short(chain.user()) : 'Connect wallet'; };
async function doConnect() { await chain.connect(); paint(); }
const route = () => { const a = location.hash.slice(2); isAddress(a) ? tokenPage(a) : (pageRun++, home()); scrollTo(0, 0); };
$('#connect').onclick = (e) => busy(e.target, async () => { await doConnect(); if (isAddress(location.hash.slice(2))) route(); return chain.user() ? short(chain.user()) : 'Connect wallet'; });
window.ethereum?.on?.('accountsChanged', async () => { await chain.connect(true).catch(() => {}); paint(); if (isAddress(location.hash.slice(2))) route(); });
addEventListener('hashchange', route);
chain.connect(true).catch(() => {}).finally(() => { paint(); route(); });
