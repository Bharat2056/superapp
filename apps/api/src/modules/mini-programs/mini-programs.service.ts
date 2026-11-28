import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../infra/infra.module.js';
import { LedgerService } from '../ledger/ledger.service.js';

@Injectable()
export class MiniProgramsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly ledgerService: LedgerService,
  ) {}

  async listMiniPrograms() {
    const res = await this.pool.query(
      `SELECT mp.id, mp.slug, mp.name, mp.icon, mp.category, mp.description,
              mp.permissions, u.handle AS merchant_handle
       FROM mini_programs mp
       JOIN users u ON u.id = mp.merchant_user_id
       WHERE mp.is_active = TRUE
       ORDER BY mp.name ASC`,
    );
    return res.rows;
  }

  async getMiniProgram(slug: string) {
    const res = await this.pool.query(
      `SELECT mp.id, mp.slug, mp.name, mp.icon, mp.category, mp.description,
              mp.permissions, mp.merchant_user_id, u.handle AS merchant_handle
       FROM mini_programs mp
       JOIN users u ON u.id = mp.merchant_user_id
       WHERE mp.slug = $1 AND mp.is_active = TRUE`,
      [slug],
    );
    const app = res.rows[0];
    if (!app) throw new NotFoundException(`Mini Program "${slug}" not found`);

    return {
      ...app,
      htmlBundle: this.buildSampleHtmlBundle(slug, app.name as string),
    };
  }

  async processPayment(
    userId: string,
    slug: string,
    input: {
      amountMinor: number;
      orderId: string;
      description: string;
      idempotencyKey?: string;
    },
  ) {
    const res = await this.pool.query(
      `SELECT id, slug, name, merchant_user_id, permissions
       FROM mini_programs
       WHERE slug = $1 AND is_active = TRUE`,
      [slug],
    );
    const app = res.rows[0];
    if (!app) throw new NotFoundException(`Mini Program "${slug}" not found`);

    const perms: string[] = Array.isArray(app.permissions) ? app.permissions : [];
    if (!perms.includes('PAYMENT')) {
      throw new ForbiddenException('This Mini Program does not have PAYMENT permission');
    }

    return this.ledgerService.payMerchant(userId, {
      merchantUserId: app.merchant_user_id as string,
      amountMinor: input.amountMinor,
      referenceId: input.orderId,
      miniAppSlug: app.slug as string,
      description: `${app.name}: ${input.description}`,
      idempotencyKey: input.idempotencyKey,
    });
  }

  private buildSampleHtmlBundle(slug: string, name: string): string {
    if (slug === 'city-ride') {
      return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  body { margin: 0; padding: 16px; background: #F4F6F8; color: #111; }
  .card { background: #FFF; border-radius: 14px; padding: 16px; margin-bottom: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
  .row { display: flex; justify-content: space-between; align-items: center; }
  .pill { background: #EAF8F0; color: #07C160; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 99px; }
  .ride-opt { border: 1.5px solid #E5E7EB; border-radius: 12px; padding: 12px; margin-top: 10px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; }
  .ride-opt.active { border-color: #07C160; background: #F2FBF6; }
  select, button { width: 100%; padding: 12px; border-radius: 10px; font-size: 15px; }
  select { border: 1px solid #DDD; background: #FFF; margin-top: 8px; }
  button { background: #07C160; color: #FFF; border: none; font-weight: 700; cursor: pointer; margin-top: 12px; }
  button:disabled { opacity: 0.5; }
  #receipt { display: none; background: #EAF8F0; border: 1px solid #B8E9CE; color: #067A3C; padding: 12px; border-radius: 10px; margin-top: 10px; font-size: 13px; }
</style>
</head>
<body>
  <div class="card">
    <div class="row">
      <div>
        <div style="font-size:18px;font-weight:700">${name}</div>
        <div id="userLine" style="font-size:12px;color:#666;margin-top:2px">Connecting to FamilyApp Bridge…</div>
      </div>
      <span id="balBadge" class="pill">NPR —</span>
    </div>
  </div>

  <div class="card">
    <div style="font-weight:700;font-size:14px">Choose Route</div>
    <select id="routeSel">
      <option value="City Center → Airport|35000">City Center → Airport (NPR 350)</option>
      <option value="Downtown → Tech Park|18000">Downtown → Tech Park (NPR 180)</option>
      <option value="North Ring → Central Mall|22000">North Ring → Central Mall (NPR 220)</option>
    </select>

    <div class="ride-opt active" data-mult="1" onclick="pickTier(this)">
      <div><b>Express Bike</b><div style="font-size:12px;color:#666">3 mins away · Fastest</div></div>
      <b id="bikePrice">NPR 350</b>
    </div>
    <div class="ride-opt" data-mult="1.6" onclick="pickTier(this)">
      <div><b>Comfort Cab</b><div style="font-size:12px;color:#666">5 mins away · AC Sedan</div></div>
      <b id="cabPrice">NPR 560</b>
    </div>

    <button id="bookBtn" onclick="bookRide()">Confirm & Pay via FamilyApp</button>
    <div id="receipt"></div>
  </div>

<script>
  let tierMult = 1;
  let tierName = 'Express Bike';

  function getSelected() {
    const [route, base] = document.getElementById('routeSel').value.split('|');
    const amountMinor = Math.round(Number(base) * tierMult);
    return { route, base: Number(base), amountMinor };
  }

  function updatePrices() {
    const { base } = getSelected();
    document.getElementById('bikePrice').textContent = 'NPR ' + (base / 100).toFixed(0);
    document.getElementById('cabPrice').textContent = 'NPR ' + Math.round((base * 1.6) / 100);
  }

  function pickTier(el) {
    document.querySelectorAll('.ride-opt').forEach(x => x.classList.remove('active'));
    el.classList.add('active');
    tierMult = Number(el.dataset.mult);
    tierName = tierMult === 1 ? 'Express Bike' : 'Comfort Cab';
  }

  document.getElementById('routeSel').addEventListener('change', updatePrices);

  async function init() {
    try {
      const user = await window.SuperApp.getAuthUser();
      document.getElementById('userLine').textContent = 'Rider: ' + user.displayName + ' (@' + user.handle + ')';
      const wallet = await window.SuperApp.getWalletBalance();
      document.getElementById('balBadge').textContent = wallet.balanceFormatted;
    } catch (e) {
      document.getElementById('userLine').textContent = 'Bridge error: ' + e.message;
    }
  }

  async function bookRide() {
    const { route, amountMinor } = getSelected();
    const btn = document.getElementById('bookBtn');
    const box = document.getElementById('receipt');
    btn.disabled = true;
    try {
      const res = await window.SuperApp.requestPayment({
        amountMinor,
        orderId: 'RIDE-' + Date.now(),
        description: tierName + ' (' + route + ')'
      });
      box.style.display = 'block';
      box.style.background = '#EAF8F0';
      box.style.color = '#067A3C';
      box.innerHTML = '<b>Driver Assigned!</b><br/>Paid NPR ' + (amountMinor / 100).toFixed(2) + '<br/>Ledger Tx: ' + res.transactionId.slice(0, 12) + '…';
      document.getElementById('balBadge').textContent = 'NPR ' + (res.balanceMinor / 100).toFixed(2);
    } catch (e) {
      box.style.display = 'block';
      box.style.background = '#FDECEA';
      box.style.color = '#B71C1C';
      box.textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  window.addEventListener('superapp-bridge-ready', init);
  if (window.SuperApp) init();
</script>
</body>
</html>`;
    }

    // Default: Quick Cafe Mini App
    return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  body { margin: 0; padding: 16px; background: #F4F6F8; color: #111; }
  .card { background: #FFF; border-radius: 14px; padding: 16px; margin-bottom: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
  .row { display: flex; justify-content: space-between; align-items: center; }
  .pill { background: #EAF8F0; color: #07C160; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 99px; }
  .item { display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-bottom: 1px solid #F0F0F0; }
  .qty { display: flex; gap: 10px; align-items: center; }
  .qbtn { width: 28px; height: 28px; border-radius: 8px; border: 1px solid #DDD; background: #FFF; font-weight: 700; cursor: pointer; }
  .payBtn { width: 100%; background: #07C160; color: #FFF; border: none; border-radius: 10px; padding: 13px; font-size: 15px; font-weight: 700; cursor: pointer; margin-top: 10px; }
  .payBtn:disabled { opacity: 0.45; }
  #receipt { display: none; background: #EAF8F0; border: 1px solid #B8E9CE; color: #067A3C; padding: 12px; border-radius: 10px; margin-top: 10px; font-size: 13px; }
</style>
</head>
<body>
  <div class="card">
    <div class="row">
      <div>
        <div style="font-size:18px;font-weight:700">${name}</div>
        <div id="userLine" style="font-size:12px;color:#666;margin-top:2px">Connecting to FamilyApp Bridge…</div>
      </div>
      <span id="balBadge" class="pill">NPR —</span>
    </div>
  </div>

  <div class="card">
    <div style="font-weight:700;font-size:14px;margin-bottom:6px">Express Menu</div>
    <div id="menu"></div>
    <button id="payBtn" class="payBtn" disabled onclick="checkout()">Add items to order</button>
    <div id="receipt"></div>
  </div>

<script>
  const MENU = [
    { id: 'tea', name: 'Masala Milk Tea', priceMinor: 6000 },
    { id: 'coffee', name: 'Iced Latte', priceMinor: 18000 },
    { id: 'momo', name: 'Steamed Dumplings (Plate)', priceMinor: 15000 },
    { id: 'bun', name: 'Butter Croissant', priceMinor: 12000 }
  ];
  const cart = {};

  function renderMenu() {
    const wrap = document.getElementById('menu');
    wrap.innerHTML = MENU.map(item => {
      const q = cart[item.id] || 0;
      return '<div class="item"><div><b>' + item.name + '</b><div style="font-size:12px;color:#666">NPR ' + (item.priceMinor / 100).toFixed(0) + '</div></div>'
        + '<div class="qty"><button class="qbtn" onclick="adj(\\'' + item.id + '\\',-1)">-</button><span>' + q + '</span><button class="qbtn" onclick="adj(\\'' + item.id + '\\',1)">+</button></div></div>';
    }).join('');
    const total = MENU.reduce((sum, i) => sum + (cart[i.id] || 0) * i.priceMinor, 0);
    const btn = document.getElementById('payBtn');
    btn.disabled = total === 0;
    btn.textContent = total === 0 ? 'Add items to order' : 'Pay NPR ' + (total / 100).toFixed(2) + ' with FamilyApp Wallet';
  }

  function adj(id, delta) {
    cart[id] = Math.max(0, (cart[id] || 0) + delta);
    renderMenu();
  }

  async function init() {
    renderMenu();
    try {
      const user = await window.SuperApp.getAuthUser();
      document.getElementById('userLine').textContent = 'Welcome, ' + user.displayName + ' (@' + user.handle + ')';
      const wallet = await window.SuperApp.getWalletBalance();
      document.getElementById('balBadge').textContent = wallet.balanceFormatted;
    } catch (e) {
      document.getElementById('userLine').textContent = 'Bridge error: ' + e.message;
    }
  }

  async function checkout() {
    const items = MENU.filter(i => (cart[i.id] || 0) > 0);
    const totalMinor = items.reduce((s, i) => s + cart[i.id] * i.priceMinor, 0);
    const desc = items.map(i => cart[i.id] + 'x ' + i.name).join(', ');
    const box = document.getElementById('receipt');
    try {
      const res = await window.SuperApp.requestPayment({
        amountMinor: totalMinor,
        orderId: 'CAFE-' + Date.now(),
        description: desc
      });
      MENU.forEach(i => cart[i.id] = 0);
      renderMenu();
      box.style.display = 'block';
      box.style.background = '#EAF8F0';
      box.style.color = '#067A3C';
      box.innerHTML = '<b>Order Placed!</b><br/>' + desc + '<br/>Ledger Tx: ' + res.transactionId.slice(0, 12) + '…';
      document.getElementById('balBadge').textContent = 'NPR ' + (res.balanceMinor / 100).toFixed(2);
    } catch (e) {
      box.style.display = 'block';
      box.style.background = '#FDECEA';
      box.style.color = '#B71C1C';
      box.textContent = e.message;
    }
  }

  window.addEventListener('superapp-bridge-ready', init);
  if (window.SuperApp) init();
</script>
</body>
</html>`;
  }
}