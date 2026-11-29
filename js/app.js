(function () {
  'use strict';

  /* =========================================================
   * 상수
   * ======================================================= */
  // 기본 카테고리 순서 = 색상 슬롯 순서 (색은 순위가 아니라 항목을 따라감)
  const EXPENSE_CATEGORIES = ['식비', '주거/통신', '교통', '쇼핑', '의료/건강', '문화/여가', '교육', '경조사/선물'];
  const INCOME_CATEGORIES = ['급여', '상여', '부수입', '이자/배당', '용돈'];
  const ASSET_CATEGORIES = ['현금', '예금/적금', '주식', '펀드/ETF', '가상자산', '부동산', '연금', '기타자산'];
  const LIABILITY = '부채';
  const OTHER = '기타';
  const MAX_SLICES = 8; // 원형그래프 최대 조각 수 (초과분은 '기타'로 묶음)

  /* =========================================================
   * 상태 / 유틸
   * ======================================================= */
  const state = { user: null, month: thisMonth(), view: 'dashboard', charts: {}, lastDashboard: null };

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function won(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR') + '원'; }
  function signedWon(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + won(Math.abs(n)); }
  function pctChange(cur, prev) { return prev ? ((cur - prev) / Math.abs(prev)) * 100 : null; }
  function fmtPct(p) { return p == null ? '—' : (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(1) + '%'; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function thisMonth() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function today() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function shiftMonth(m, delta) {
    const [y, mo] = m.split('-').map(Number);
    const d = new Date(y, mo - 1 + delta, 1);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }
  function monthLabel(m) { const [y, mo] = m.split('-'); return y + '년 ' + Number(mo) + '월'; }
  function shortMonth(m) { return Number(m.split('-')[1]) + '월'; }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  let loadingCount = 0;
  function loading(on) {
    loadingCount = Math.max(0, loadingCount + (on ? 1 : -1));
    $('#loading').hidden = loadingCount === 0;
  }
  async function api(action, payload) {
    loading(true);
    try {
      return await Api.call(action, payload);
    } catch (e) {
      if (e.code === 'AUTH') { showAuth(); }
      throw e;
    } finally {
      loading(false);
    }
  }

  let toastTimer;
  function toast(msg, isError) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'toast' + (isError ? ' error' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
  }
  function fail(e) { toast(e.message || String(e), true); }

  /* =========================================================
   * 색상 (팔레트는 css/style.css 의 --s1 ~ --s8)
   * ======================================================= */
  function palette() { return [1, 2, 3, 4, 5, 6, 7, 8].map((i) => cssVar('--s' + i)); }

  /**
   * entries: [{label, value}] → 상위 항목 + '기타'로 묶고, 각 항목에 고정 색상 지정.
   * 기본 카테고리는 항상 같은 색, 사용자 정의 카테고리는 남는 슬롯을 차례로 사용.
   */
  function sliceAndColor(entries, defaults) {
    const pal = palette();
    const sorted = entries.filter((e) => e.value > 0 && e.label !== OTHER).sort((a, b) => b.value - a.value);
    const otherFromInput = entries.filter((e) => e.label === OTHER).reduce((s, e) => s + e.value, 0);
    const needsOther = otherFromInput > 0 || sorted.length > MAX_SLICES;
    const keep = needsOther ? sorted.slice(0, MAX_SLICES - 1) : sorted;
    const restSum = sorted.slice(keep.length).reduce((s, e) => s + e.value, 0) + otherFromInput;

    const used = new Set();
    const colorOf = {};
    keep.forEach((e) => {
      const i = defaults.indexOf(e.label);
      if (i >= 0 && i < pal.length) { colorOf[e.label] = pal[i]; used.add(i); }
    });
    let next = 0;
    keep.forEach((e) => {
      if (colorOf[e.label]) return;
      while (used.has(next)) next++;
      colorOf[e.label] = pal[next] || cssVar('--s-other');
      used.add(next);
    });

    const out = keep.map((e) => ({ label: e.label, value: e.value, color: colorOf[e.label] }));
    if (restSum > 0) out.push({ label: OTHER, value: restSum, color: cssVar('--s-other') });
    return out;
  }

  /* =========================================================
   * 인증 화면
   * ======================================================= */
  function showAuth() {
    state.user = null;
    $('#app-view').hidden = true;
    $('#auth-view').hidden = false;
  }

  function authMsg(text, kind) {
    const el = $('#auth-msg');
    el.textContent = text;
    el.className = 'msg ' + (kind || 'error');
    el.hidden = !text;
  }

  function switchAuthTab(tab) {
    $$('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b.dataset.authTab === tab));
    $('#login-form').hidden = tab !== 'login';
    $('#register-form').hidden = tab !== 'register';
    authMsg('');
  }

  $$('[data-auth-tab]').forEach((b) => b.addEventListener('click', () => switchAuthTab(b.dataset.authTab)));

  $('#login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    authMsg('');
    try {
      const res = await api('login', { email: f.email.value, password: f.password.value });
      Api.token.set(res.token);
      f.reset();
      enterApp(res.user);
    } catch (e) { authMsg(e.message); }
  });

  $('#register-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    if (f.password.value !== f.password2.value) { authMsg('비밀번호 확인이 일치하지 않습니다.'); return; }
    try {
      const res = await api('register', { name: f.name.value, email: f.email.value, password: f.password.value });
      const email = f.email.value;
      f.reset();
      switchAuthTab('login');
      $('#login-form').email.value = email;
      authMsg(res.message, 'ok');
    } catch (e) { authMsg(e.message); }
  });

  $('#btn-logout').addEventListener('click', async () => {
    try { await api('logout'); } catch (e) { /* 이미 만료된 경우 무시 */ }
    Api.token.clear();
    showAuth();
  });

  // 비밀번호 변경
  const pwDialog = $('#pw-dialog');
  $('#btn-password').addEventListener('click', () => { $('#pw-form').reset(); pwDialog.showModal(); });
  $('#pw-cancel').addEventListener('click', () => pwDialog.close());
  $('#pw-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try {
      await api('changePassword', { current: f.current.value, next: f.next.value });
      pwDialog.close();
      toast('비밀번호가 변경되었습니다.');
    } catch (e) { fail(e); }
  });

  /* =========================================================
   * 앱 진입 / 네비게이션
   * ======================================================= */
  function enterApp(user) {
    state.user = user;
    $('#auth-view').hidden = true;
    $('#app-view').hidden = false;
    $('#user-name').textContent = user.name + (user.role === 'admin' ? ' (관리자)' : '') + '님';
    $('#nav-admin').hidden = user.role !== 'admin';
    $('#month-input').value = state.month;
    if (user.role === 'admin') refreshPendingBadge();
    go('dashboard');
  }

  function go(view) {
    state.view = view;
    $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + view; });
    $('#month-bar').hidden = view === 'admin';
    reload();
  }

  function reload() {
    const fn = { dashboard: loadDashboard, transactions: loadTransactions, assets: loadAssets, admin: loadUsers }[state.view];
    if (fn) fn().catch(fail);
  }

  $$('#nav button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

  function setMonth(m) {
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    state.month = m;
    $('#month-input').value = m;
    reload();
  }
  $('#month-input').addEventListener('change', (e) => setMonth(e.target.value));
  $('#prev-month').addEventListener('click', () => setMonth(shiftMonth(state.month, -1)));
  $('#next-month').addEventListener('click', () => setMonth(shiftMonth(state.month, 1)));

  /* =========================================================
   * 대시보드
   * ======================================================= */
  async function loadDashboard() {
    const d = await api('dashboard', { month: state.month });
    state.lastDashboard = d;
    renderDashboard(d);
  }

  function deltaHtml(cur, prev, upIsGood, prevLabel) {
    const diff = cur - prev;
    const p = pctChange(cur, prev);
    if (!prev && !cur) return '<span class="delta-flat">' + prevLabel + ' 대비 변동 없음</span>';
    if (!prev) return '<span class="delta-flat">' + prevLabel + ' 기록 없음</span>';
    if (diff === 0) return '<span class="delta-flat">' + prevLabel + ' 대비 동일</span>';
    const good = (diff > 0) === upIsGood;
    const arrow = diff > 0 ? '▲' : '▼';
    return prevLabel + ' 대비 <span class="' + (good ? 'delta-good' : 'delta-bad') + '">' +
      arrow + ' ' + esc(fmtPct(p)) + '</span> (' + esc(signedWon(diff)) + ')';
  }

  function renderDashboard(d) {
    const cur = d.current, prev = d.previous;
    const pl = shortMonth(d.prevMonth);

    // KPI 카드
    const kpis = [
      { label: '수입', value: cur.tx.income, delta: deltaHtml(cur.tx.income, prev.tx.income, true, pl) },
      { label: '지출', value: cur.tx.expense, delta: deltaHtml(cur.tx.expense, prev.tx.expense, false, pl) },
      {
        label: '순수익 (수입 − 지출)', value: cur.tx.net,
        delta: cur.tx.savingRate == null ? '저축률 —' : '저축률 ' + cur.tx.savingRate.toFixed(1) + '%',
      },
      {
        label: '순자산', value: cur.assets.netWorth,
        delta: cur.assets.count ? deltaHtml(cur.assets.netWorth, prev.assets.count ? prev.assets.netWorth : 0, true, pl) : '<span class="delta-flat">자산 미입력</span>',
      },
    ];
    $('#kpis').innerHTML = kpis.map((k) =>
      '<div class="kpi"><div class="kpi-label">' + esc(k.label) + '</div>' +
      '<div class="kpi-value">' + esc(won(k.value)) + '</div>' +
      '<div class="kpi-delta">' + k.delta + '</div></div>').join('');

    renderInsights(d);

    // 원형그래프
    const expSlices = sliceAndColor(toEntries(cur.tx.expenseByCat), EXPENSE_CATEGORIES);
    const assetSlices = sliceAndColor(toEntries(cur.assets.byCat), ASSET_CATEGORIES);
    $('#expense-pie-sub').textContent = cur.tx.expense ? '총 ' + won(cur.tx.expense) : '';
    $('#asset-pie-sub').textContent = cur.assets.assets ? '총자산 ' + won(cur.assets.assets) + (cur.assets.liabilities ? ' · 부채 ' + won(cur.assets.liabilities) : '') : '';
    drawPie('expense-pie', expSlices);
    drawPie('asset-pie', assetSlices);

    drawTrend(d.trend);
    drawNetWorth(d.trend);

    renderCompareTable('#expense-compare', cur.tx.expenseByCat, prev.tx.expenseByCat, EXPENSE_CATEGORIES, {
      prevLabel: shortMonth(d.prevMonth), curLabel: shortMonth(d.month), upIsGood: false, totalLabel: '합계',
    });
    const curA = Object.assign({}, cur.assets.byCat);
    const prevA = Object.assign({}, prev.assets.byCat);
    renderCompareTable('#asset-compare', curA, prevA, ASSET_CATEGORIES, {
      prevLabel: shortMonth(d.prevMonth), curLabel: shortMonth(d.month), upIsGood: true, totalLabel: '총자산',
      extraRows: [{ label: LIABILITY, cur: cur.assets.liabilities, prev: prev.assets.liabilities, upIsGood: false }],
      footer: { label: '순자산', cur: cur.assets.netWorth, prev: prev.assets.netWorth },
    });
  }

  function toEntries(obj) { return Object.keys(obj || {}).map((k) => ({ label: k, value: obj[k] })); }

  /* ---------- 전월 대비 인사이트 ---------- */
  function renderInsights(d) {
    const cur = d.current.tx, prev = d.previous.tx;
    const ca = d.current.assets, pa = d.previous.assets;
    const pm = monthLabel(d.prevMonth);
    const items = []; // {kind: good|bad|info, text}

    if (!cur.count && !ca.count) {
      items.push({ kind: 'info', text: monthLabel(d.month) + ' 데이터가 없습니다. 수입·지출 또는 자산 현황을 입력해 보세요.' });
    }

    // 지출 총액
    if (cur.expense || prev.expense) {
      if (!prev.expense) items.push({ kind: 'info', text: pm + ' 지출 기록이 없어 전월 비교를 할 수 없습니다.' });
      else {
        const diff = cur.expense - prev.expense;
        if (diff === 0) items.push({ kind: 'info', text: '지출이 전월과 같습니다 (' + won(cur.expense) + ').' });
        else items.push({
          kind: diff > 0 ? 'bad' : 'good',
          text: '지출이 전월보다 ' + won(Math.abs(diff)) + ' (' + fmtPct(Math.abs(pctChange(cur.expense, prev.expense))).replace('+', '') + ') ' + (diff > 0 ? '늘었습니다.' : '줄었습니다.'),
        });
      }
    }

    // 수입 총액
    if (cur.income && prev.income && cur.income !== prev.income) {
      const diff = cur.income - prev.income;
      items.push({
        kind: diff > 0 ? 'good' : 'bad',
        text: '수입이 전월보다 ' + won(Math.abs(diff)) + ' (' + fmtPct(Math.abs(pctChange(cur.income, prev.income))).replace('+', '') + ') ' + (diff > 0 ? '늘었습니다.' : '줄었습니다.'),
      });
    }

    // 저축률
    if (cur.savingRate != null && prev.savingRate != null) {
      const diff = cur.savingRate - prev.savingRate;
      if (Math.abs(diff) >= 0.1) items.push({
        kind: diff > 0 ? 'good' : 'bad',
        text: '저축률이 ' + prev.savingRate.toFixed(1) + '%에서 ' + cur.savingRate.toFixed(1) + '%로 ' + (diff > 0 ? '올랐습니다.' : '내려갔습니다.'),
      });
    } else if (cur.income && cur.net < 0) {
      items.push({ kind: 'bad', text: '이번 달은 지출이 수입보다 ' + won(-cur.net) + ' 많습니다.' });
    }

    // 카테고리별 증감
    const cats = new Set(Object.keys(cur.expenseByCat).concat(Object.keys(prev.expenseByCat)));
    const changes = Array.from(cats).map((c) => ({ c, diff: (cur.expenseByCat[c] || 0) - (prev.expenseByCat[c] || 0), prev: prev.expenseByCat[c] || 0 }));
    if (prev.expense) {
      const up = changes.filter((x) => x.diff > 0).sort((a, b) => b.diff - a.diff)[0];
      const down = changes.filter((x) => x.diff < 0).sort((a, b) => a.diff - b.diff)[0];
      if (up) items.push({ kind: 'bad', text: '가장 많이 늘어난 지출: ' + up.c + ' ' + signedWon(up.diff) + (up.prev ? ' (' + fmtPct(pctChange(up.prev + up.diff, up.prev)) + ')' : ' (신규)') });
      if (down) items.push({ kind: 'good', text: '가장 많이 줄어든 지출: ' + down.c + ' ' + signedWon(down.diff) + ' (' + fmtPct(pctChange(down.prev + down.diff, down.prev)) + ')' });
    }

    // 최대 비중 카테고리
    const top = toEntries(cur.expenseByCat).sort((a, b) => b.value - a.value)[0];
    if (top && cur.expense) {
      items.push({ kind: 'info', text: '이번 달 지출의 ' + ((top.value / cur.expense) * 100).toFixed(1) + '%가 ' + top.label + '입니다 (' + won(top.value) + ').' });
    }

    // 순자산
    if (ca.count && pa.count) {
      const diff = ca.netWorth - pa.netWorth;
      if (diff !== 0) items.push({
        kind: diff > 0 ? 'good' : 'bad',
        text: '순자산이 전월보다 ' + won(Math.abs(diff)) + ' (' + fmtPct(Math.abs(pctChange(ca.netWorth, pa.netWorth))).replace('+', '') + ') ' + (diff > 0 ? '늘었습니다.' : '줄었습니다.'),
      });
    } else if (ca.count && !pa.count) {
      items.push({ kind: 'info', text: pm + ' 자산 기록이 없어 순자산 변화를 비교할 수 없습니다.' });
    }

    const icon = { good: ['▲', 'delta-good', '긍정'], bad: ['▼', 'delta-bad', '주의'], info: ['•', 'delta-flat', '참고'] };
    $('#insights').innerHTML = items.map((it) => {
      const [sym, cls, aria] = icon[it.kind];
      return '<li><span class="ico ' + cls + '" aria-label="' + aria + '">' + sym + '</span><span>' + esc(it.text) + '</span></li>';
    }).join('');
  }

  /* ---------- 전월 대비 비교 테이블 ---------- */
  function renderCompareTable(sel, curObj, prevObj, defaults, opt) {
    const labels = Array.from(new Set(Object.keys(curObj).concat(Object.keys(prevObj))));
    const el = $(sel);
    if (!labels.length && !(opt.extraRows || []).some((r) => r.cur || r.prev)) {
      el.innerHTML = '<tbody><tr><td class="empty">비교할 데이터가 없습니다.</td></tr></tbody>';
      return;
    }
    // 원형그래프와 같은 색을 쓰기 위해 이번 달 기준으로 색상 지정
    const colorMap = {};
    sliceAndColor(toEntries(curObj), defaults).forEach((s) => { colorMap[s.label] = s.color; });

    const rows = labels.map((l) => ({ label: l, cur: curObj[l] || 0, prev: prevObj[l] || 0, upIsGood: opt.upIsGood }))
      .sort((a, b) => b.cur - a.cur || b.prev - a.prev);
    const totalCur = rows.reduce((s, r) => s + r.cur, 0);
    const totalPrev = rows.reduce((s, r) => s + r.prev, 0);

    const line = (r, isTotal) => {
      const diff = r.cur - r.prev;
      const p = pctChange(r.cur, r.prev);
      const cls = diff === 0 ? 'delta-flat' : ((diff > 0) === r.upIsGood ? 'delta-good' : 'delta-bad');
      const arrow = diff > 0 ? '▲ ' : diff < 0 ? '▼ ' : '';
      const sw = !isTotal && colorMap[r.label] ? '<span class="swatch" style="background:' + colorMap[r.label] + '"></span>' : '';
      return '<tr><td>' + sw + esc(r.label) + '</td>' +
        '<td class="num">' + esc(won(r.prev)) + '</td>' +
        '<td class="num">' + esc(won(r.cur)) + '</td>' +
        '<td class="num ' + cls + '">' + arrow + esc(signedWon(diff).replace(/^[+−]/, '')) + '</td>' +
        '<td class="num ' + cls + '">' + (r.prev ? esc(fmtPct(p)) : (r.cur ? '신규' : '—')) + '</td></tr>';
    };

    let html = '<thead><tr><th>항목</th><th class="num">' + esc(opt.prevLabel) + '</th><th class="num">' + esc(opt.curLabel) +
      '</th><th class="num">증감</th><th class="num">증감률</th></tr></thead><tbody>';
    html += rows.map((r) => line(r)).join('');
    html += '</tbody><tfoot>';
    html += line({ label: opt.totalLabel, cur: totalCur, prev: totalPrev, upIsGood: opt.upIsGood }, true);
    (opt.extraRows || []).forEach((r) => { if (r.cur || r.prev) html += line(r, true); });
    if (opt.footer) html += line({ label: opt.footer.label, cur: opt.footer.cur, prev: opt.footer.prev, upIsGood: true }, true);
    html += '</tfoot>';
    el.innerHTML = html;
  }

  /* ---------- 차트 ---------- */
  function chartBase() {
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.color = cssVar('--text-2');
    Chart.defaults.borderColor = cssVar('--grid');
  }

  function destroyChart(id) {
    if (state.charts[id]) { state.charts[id].destroy(); delete state.charts[id]; }
  }

  function tooltipBase() {
    return {
      backgroundColor: cssVar('--surface'),
      titleColor: cssVar('--text'),
      bodyColor: cssVar('--text'),
      borderColor: cssVar('--axis'),
      borderWidth: 1,
      padding: 10,
      boxPadding: 4,
      usePointStyle: true,
    };
  }

  function drawPie(id, slices) {
    destroyChart(id);
    const canvas = document.getElementById(id);
    const empty = document.getElementById(id + '-empty');
    const has = slices.length > 0;
    canvas.parentElement.hidden = !has;
    empty.hidden = has;
    if (!has) return;
    chartBase();
    const total = slices.reduce((s, x) => s + x.value, 0);
    const narrow = window.innerWidth < 560;
    state.charts[id] = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: slices.map((s) => s.label),
        datasets: [{
          data: slices.map((s) => s.value),
          backgroundColor: slices.map((s) => s.color),
          borderColor: cssVar('--surface'),
          borderWidth: 2,
          hoverOffset: 6,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '58%',
        plugins: {
          legend: {
            position: narrow ? 'bottom' : 'right',
            labels: {
              usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 10, padding: 12, color: cssVar('--text'),
              generateLabels(chart) {
                const ds = chart.data.datasets[0];
                return chart.data.labels.map((l, i) => ({
                  text: l + '  ' + ((ds.data[i] / total) * 100).toFixed(1) + '%',
                  fillStyle: ds.backgroundColor[i], strokeStyle: ds.backgroundColor[i],
                  fontColor: cssVar('--text'), index: i, hidden: !chart.getDataVisibility(i),
                  pointStyle: 'rectRounded',
                }));
              },
            },
            onClick(e, item, legend) { legend.chart.toggleDataVisibility(item.index); legend.chart.update(); },
          },
          tooltip: Object.assign(tooltipBase(), {
            callbacks: {
              label(ctx) { return ' ' + ctx.label + ': ' + won(ctx.raw) + ' (' + ((ctx.raw / total) * 100).toFixed(1) + '%)'; },
            },
          }),
        },
      },
    });
  }

  function axisOpts() {
    return {
      x: { grid: { display: false }, border: { color: cssVar('--axis') } },
      y: {
        beginAtZero: true,
        grid: { color: cssVar('--grid') },
        border: { display: false },
        ticks: { callback: (v) => compactWon(v) },
      },
    };
  }

  function compactWon(v) {
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(a % 1e8 ? 1 : 0) + '억';
    if (a >= 1e4) return Math.round(v / 1e4).toLocaleString('ko-KR') + '만';
    return v.toLocaleString('ko-KR');
  }

  function drawTrend(trend) {
    const id = 'trend-bar';
    destroyChart(id);
    chartBase();
    const pal = palette();
    state.charts[id] = new Chart(document.getElementById(id), {
      type: 'bar',
      data: {
        labels: trend.map((t) => shortMonth(t.month)),
        datasets: [
          { label: '수입', data: trend.map((t) => t.income), backgroundColor: pal[0], borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22 },
          { label: '지출', data: trend.map((t) => t.expense), backgroundColor: pal[1], borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22 },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        datasets: { bar: { categoryPercentage: 0.6, barPercentage: 0.9 } },
        scales: axisOpts(),
        plugins: {
          legend: { position: 'top', align: 'end', labels: { usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 10, color: cssVar('--text') } },
          tooltip: Object.assign(tooltipBase(), {
            callbacks: {
              title: (items) => monthLabel(trend[items[0].dataIndex].month),
              label: (ctx) => ' ' + ctx.dataset.label + ': ' + won(ctx.raw),
              footer: (items) => '순수익: ' + signedWon(trend[items[0].dataIndex].net),
            },
          }),
        },
      },
    });
  }

  function drawNetWorth(trend) {
    const id = 'networth-line';
    destroyChart(id);
    chartBase();
    const color = palette()[0];
    const data = trend.map((t) => (t.hasAssets ? t.netWorth : null));
    const scales = axisOpts();
    scales.y.beginAtZero = false;
    state.charts[id] = new Chart(document.getElementById(id), {
      type: 'line',
      data: {
        labels: trend.map((t) => shortMonth(t.month)),
        datasets: [{
          label: '순자산', data, borderColor: color, backgroundColor: color,
          borderWidth: 2, pointRadius: 4, pointHoverRadius: 6,
          pointBorderColor: cssVar('--surface'), pointBorderWidth: 2, tension: 0.25, spanGaps: true,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales,
        plugins: {
          legend: { display: false },
          tooltip: Object.assign(tooltipBase(), {
            callbacks: {
              title: (items) => monthLabel(trend[items[0].dataIndex].month),
              label: (ctx) => ' 순자산: ' + won(ctx.raw),
              afterLabel: (ctx) => {
                const i = ctx.dataIndex;
                for (let j = i - 1; j >= 0; j--) {
                  if (data[j] != null) return ' 전기 대비: ' + signedWon(ctx.raw - data[j]);
                }
                return '';
              },
            },
          }),
        },
      },
    });
  }

  // 시스템 다크모드 전환 시 차트 색 다시 그리기
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const rerender = () => { if (state.view === 'dashboard' && state.lastDashboard) renderDashboard(state.lastDashboard); };
    if (mq.addEventListener) mq.addEventListener('change', rerender);
  }
  // 화면 폭이 모바일/데스크톱 경계를 넘을 때만 다시 그림 (범례 위치 변경)
  let wasNarrow = window.innerWidth < 560;
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const narrow = window.innerWidth < 560;
      if (narrow === wasNarrow) return;
      wasNarrow = narrow;
      if (state.view === 'dashboard' && state.lastDashboard) renderDashboard(state.lastDashboard);
    }, 250);
  });

  /* =========================================================
   * 수입·지출
   * ======================================================= */
  const txForm = $('#tx-form');
  let txCache = [];

  function fillCategoryList() {
    const list = txForm.type.value === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const used = txCache.filter((t) => t.type === txForm.type.value).map((t) => t.category);
    const all = Array.from(new Set(list.concat(used, [OTHER])));
    $('#tx-categories').innerHTML = all.map((c) => '<option value="' + esc(c) + '">').join('');
  }
  txForm.type.addEventListener('change', fillCategoryList);

  function resetTxForm() {
    txForm.reset();
    txForm.id.value = '';
    txForm.date.value = today().slice(0, 7) === state.month ? today() : state.month + '-01';
    $('#tx-form-title').textContent = '내역 추가';
    $('#tx-cancel').hidden = true;
    fillCategoryList();
  }
  $('#tx-cancel').addEventListener('click', resetTxForm);

  async function loadTransactions() {
    txCache = await api('listTransactions', { month: state.month });
    resetTxForm();
    renderTransactions();
  }

  function renderTransactions() {
    const inc = txCache.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const exp = txCache.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    $('#tx-summary').textContent = '수입 ' + won(inc) + ' · 지출 ' + won(exp) + ' · ' + txCache.length + '건';
    const el = $('#tx-table');
    if (!txCache.length) { el.innerHTML = '<tbody><tr><td class="empty">' + esc(monthLabel(state.month)) + ' 내역이 없습니다.</td></tr></tbody>'; return; }
    el.innerHTML = '<thead><tr><th>날짜</th><th>구분</th><th>카테고리</th><th class="num">금액</th><th>메모</th><th></th></tr></thead><tbody>' +
      txCache.map((t) =>
        '<tr><td>' + esc(t.date.slice(5).replace('-', '.')) + '</td>' +
        '<td><span class="pill ' + (t.type === 'income' ? 'income">수입' : 'expense">지출') + '</span></td>' +
        '<td>' + esc(t.category) + '</td>' +
        '<td class="num">' + esc(won(t.amount)) + '</td>' +
        '<td class="memo">' + esc(t.memo) + '</td>' +
        '<td class="actions"><button class="btn ghost sm" data-edit="' + esc(t.id) + '">수정</button>' +
        '<button class="btn ghost sm danger" data-del="' + esc(t.id) + '">삭제</button></td></tr>').join('') +
      '</tbody>';
  }

  $('#tx-table').addEventListener('click', async (ev) => {
    const editId = ev.target.dataset.edit, delId = ev.target.dataset.del;
    if (editId) {
      const t = txCache.find((x) => x.id === editId);
      if (!t) return;
      txForm.id.value = t.id;
      txForm.date.value = t.date;
      txForm.type.value = t.type;
      fillCategoryList();
      txForm.category.value = t.category;
      txForm.amount.value = t.amount;
      txForm.memo.value = t.memo;
      $('#tx-form-title').textContent = '내역 수정';
      $('#tx-cancel').hidden = false;
      txForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (delId) {
      if (!confirm('이 내역을 삭제할까요?')) return;
      try { await api('deleteTransaction', { id: delId }); toast('삭제되었습니다.'); await loadTransactions(); } catch (e) { fail(e); }
    }
  });

  txForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = txForm;
    try {
      const saved = await api('saveTransaction', {
        id: f.id.value || undefined, date: f.date.value, type: f.type.value,
        category: f.category.value, amount: Number(f.amount.value), memo: f.memo.value,
      });
      toast('저장되었습니다.');
      // 다른 달 날짜로 저장한 경우 해당 달로 이동
      if (saved.date.slice(0, 7) !== state.month) { setMonth(saved.date.slice(0, 7)); return; }
      await loadTransactions();
    } catch (e) { fail(e); }
  });

  /* =========================================================
   * 자산 현황
   * ======================================================= */
  const assetForm = $('#asset-form');
  let assetCache = [];
  $('#asset-category').innerHTML = ASSET_CATEGORIES.concat([LIABILITY]).map((c) => '<option>' + esc(c) + '</option>').join('');

  function resetAssetForm() {
    assetForm.reset();
    assetForm.id.value = '';
    $('#asset-form-title').textContent = '자산 추가';
    $('#asset-cancel').hidden = true;
  }
  $('#asset-cancel').addEventListener('click', resetAssetForm);

  async function loadAssets() {
    assetCache = await api('listAssets', { month: state.month });
    resetAssetForm();
    renderAssets();
  }

  function renderAssets() {
    const assets = assetCache.filter((a) => a.category !== LIABILITY).reduce((s, a) => s + a.amount, 0);
    const debt = assetCache.filter((a) => a.category === LIABILITY).reduce((s, a) => s + a.amount, 0);
    $('#asset-summary').textContent = '총자산 ' + won(assets) + ' · 부채 ' + won(debt) + ' · 순자산 ' + won(assets - debt);
    $('#btn-copy-assets').hidden = assetCache.length > 0;

    const colorMap = {};
    const byCat = {};
    assetCache.forEach((a) => { if (a.category !== LIABILITY) byCat[a.category] = (byCat[a.category] || 0) + a.amount; });
    sliceAndColor(toEntries(byCat), ASSET_CATEGORIES).forEach((s) => { colorMap[s.label] = s.color; });

    const el = $('#asset-table');
    if (!assetCache.length) {
      el.innerHTML = '<tbody><tr><td class="empty">' + esc(monthLabel(state.month)) + ' 자산 데이터가 없습니다. 직접 추가하거나 \'전월 자산 불러오기\'를 사용하세요.</td></tr></tbody>';
      return;
    }
    const order = ASSET_CATEGORIES.concat([LIABILITY]);
    const rows = assetCache.slice().sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || b.amount - a.amount);
    el.innerHTML = '<thead><tr><th>분류</th><th>자산명</th><th class="num">금액</th><th>메모</th><th></th></tr></thead><tbody>' +
      rows.map((a) => {
        const sw = colorMap[a.category] ? '<span class="swatch" style="background:' + colorMap[a.category] + '"></span>' : '';
        const amt = a.category === LIABILITY ? '<span class="delta-bad">−' + esc(won(a.amount)) + '</span>' : esc(won(a.amount));
        return '<tr><td>' + sw + esc(a.category) + '</td><td>' + esc(a.name) + '</td><td class="num">' + amt + '</td>' +
          '<td class="memo">' + esc(a.memo) + '</td>' +
          '<td class="actions"><button class="btn ghost sm" data-edit="' + esc(a.id) + '">수정</button>' +
          '<button class="btn ghost sm danger" data-del="' + esc(a.id) + '">삭제</button></td></tr>';
      }).join('') +
      '</tbody><tfoot><tr><td colspan="2">순자산</td><td class="num">' + esc(won(assets - debt)) + '</td><td colspan="2"></td></tr></tfoot>';
  }

  $('#asset-table').addEventListener('click', async (ev) => {
    const editId = ev.target.dataset.edit, delId = ev.target.dataset.del;
    if (editId) {
      const a = assetCache.find((x) => x.id === editId);
      if (!a) return;
      assetForm.id.value = a.id;
      assetForm.category.value = a.category;
      assetForm.name.value = a.name;
      assetForm.amount.value = a.amount;
      assetForm.memo.value = a.memo;
      $('#asset-form-title').textContent = '자산 수정';
      $('#asset-cancel').hidden = false;
      assetForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (delId) {
      if (!confirm('이 자산 항목을 삭제할까요?')) return;
      try { await api('deleteAsset', { id: delId }); toast('삭제되었습니다.'); await loadAssets(); } catch (e) { fail(e); }
    }
  });

  assetForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = assetForm;
    try {
      await api('saveAsset', {
        id: f.id.value || undefined, month: state.month, category: f.category.value,
        name: f.name.value, amount: Number(f.amount.value), memo: f.memo.value,
      });
      toast('저장되었습니다.');
      await loadAssets();
    } catch (e) { fail(e); }
  });

  $('#btn-copy-assets').addEventListener('click', async () => {
    try {
      const n = await api('copyAssets', { month: state.month });
      toast(monthLabel(shiftMonth(state.month, -1)) + ' 자산 ' + n + '건을 불러왔습니다. 금액을 이번 달 기준으로 수정하세요.');
      await loadAssets();
    } catch (e) { fail(e); }
  });

  /* =========================================================
   * 회원 관리 (관리자)
   * ======================================================= */
  let userCache = [];
  const STATUS_LABEL = { pending: '승인 대기', approved: '승인됨', rejected: '거절됨' };

  async function refreshPendingBadge() {
    try {
      userCache = await Api.call('listUsers');
      updateBadge();
    } catch (e) { /* 배지는 실패해도 무시 */ }
  }
  function updateBadge() {
    const n = userCache.filter((u) => u.status === 'pending').length;
    const b = $('#pending-badge');
    b.textContent = n;
    b.hidden = n === 0;
  }

  async function loadUsers() {
    userCache = await api('listUsers');
    updateBadge();
    renderUsers();
  }

  function renderUsers() {
    const me = state.user;
    $('#user-table').innerHTML = '<thead><tr><th>이름</th><th>이메일</th><th>상태</th><th>권한</th><th>가입일</th><th></th></tr></thead><tbody>' +
      userCache.map((u) => {
        const self = u.id === me.id;
        let actions = '';
        if (self) actions = '<span class="muted">본인</span>';
        else {
          const id = esc(u.id);
          if (u.status !== 'approved') actions += '<button class="btn primary sm" data-act="approve" data-id="' + id + '">승인</button>';
          if (u.status === 'pending') actions += '<button class="btn ghost sm danger" data-act="reject" data-id="' + id + '">거절</button>';
          if (u.status === 'approved') actions += '<button class="btn ghost sm" data-act="reject" data-id="' + id + '">접근 차단</button>';
          actions += '<button class="btn ghost sm" data-act="role" data-id="' + id + '">' + (u.role === 'admin' ? '일반으로' : '관리자로') + '</button>';
          actions += '<button class="btn ghost sm danger" data-act="delete" data-id="' + id + '">삭제</button>';
        }
        return '<tr><td>' + esc(u.name) + '</td><td>' + esc(u.email) + '</td>' +
          '<td><span class="pill ' + esc(u.status) + '">' + esc(STATUS_LABEL[u.status] || u.status) + '</span></td>' +
          '<td>' + (u.role === 'admin' ? '<span class="pill admin">관리자</span>' : '일반') + '</td>' +
          '<td>' + esc((u.createdAt || '').slice(0, 10)) + '</td>' +
          '<td class="actions">' + actions + '</td></tr>';
      }).join('') + '</tbody>';
  }

  $('#user-table').addEventListener('click', async (ev) => {
    const act = ev.target.dataset.act, id = ev.target.dataset.id;
    if (!act) return;
    const u = userCache.find((x) => x.id === id);
    if (!u) return;
    try {
      if (act === 'approve') await api('setUserStatus', { userId: id, status: 'approved' });
      else if (act === 'reject') {
        if (!confirm(u.name + ' 님의 접근을 ' + (u.status === 'pending' ? '거절' : '차단') + '할까요?')) return;
        await api('setUserStatus', { userId: id, status: 'rejected' });
      } else if (act === 'role') {
        await api('setUserRole', { userId: id, role: u.role === 'admin' ? 'user' : 'admin' });
      } else if (act === 'delete') {
        if (!confirm(u.name + ' 님의 계정과 모든 자산 데이터를 삭제할까요? 되돌릴 수 없습니다.')) return;
        await api('deleteUser', { userId: id });
      }
      toast('처리되었습니다.');
      await loadUsers();
    } catch (e) { fail(e); }
  });

  /* =========================================================
   * 시작
   * ======================================================= */
  (async function init() {
    if (!Api.token.get()) { showAuth(); return; }
    try {
      const user = await api('me');
      enterApp(user);
    } catch (e) {
      showAuth();
    }
  })();
})();
