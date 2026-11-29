/**
 * 개인자산 관리시스템 - Google Apps Script 백엔드
 *
 * 구글 스프레드시트를 DB로 사용합니다.
 * 스프레드시트 > 확장 프로그램 > Apps Script 에 이 파일 내용을 붙여넣고
 * "웹 앱"으로 배포하세요. (자세한 방법은 README.md 참고)
 *
 * 시트 구성 (처음 요청 시 자동 생성)
 *   Users        : 회원 (첫 번째 가입자는 자동으로 관리자 + 승인)
 *   Sessions     : 로그인 세션 토큰
 *   Transactions : 수입/지출 내역
 *   Assets       : 월별 자산/부채 현황
 */

const CONFIG = {
  SESSION_DAYS: 7,          // 로그인 유지 기간(일)
  HASH_ROUNDS: 300,         // 비밀번호 해시 반복 횟수
  MAX_LOGIN_FAILS: 5,       // 연속 로그인 실패 허용 횟수
  LOCK_MINUTES: 10,         // 실패 초과 시 잠금 시간(분)
};

const SHEETS = {
  Users:        ['id', 'email', 'name', 'pwHash', 'salt', 'role', 'status', 'createdAt', 'approvedAt'],
  Sessions:     ['token', 'userId', 'expiresAt'],
  Transactions: ['id', 'userId', 'date', 'type', 'category', 'amount', 'memo', 'createdAt'],
  Assets:       ['id', 'userId', 'month', 'category', 'name', 'amount', 'memo', 'createdAt'],
};

// 숫자로 저장할 열. 나머지 열은 모두 텍스트 서식(@)으로 지정해
// '2026-11' → 날짜, '1e5' → 숫자 같은 스프레드시트 자동 변환을 막습니다.
const NUMBER_COLUMNS = ['amount', 'expiresAt'];

const LIABILITY_CATEGORY = '부채';

/* =========================================================
 * 진입점
 * ======================================================= */

function doGet() {
  return json_({ ok: true, message: '개인자산 관리 API가 동작 중입니다.' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: '잘못된 요청 형식입니다.' });
  }
  try {
    const data = route_(String(req.action || ''), req.payload || {}, req.token);
    return json_({ ok: true, data: data });
  } catch (err) {
    return json_({ ok: false, error: err.message || String(err), code: err.code || '' });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

const PUBLIC_ACTIONS = {
  register: register,
  login: login,
};

const USER_ACTIONS = {
  me: me,
  logout: logout,
  changePassword: changePassword,
  dashboard: dashboard,
  listTransactions: listTransactions,
  saveTransaction: saveTransaction,
  deleteTransaction: deleteTransaction,
  listAssets: listAssets,
  saveAsset: saveAsset,
  deleteAsset: deleteAsset,
  copyAssets: copyAssets,
};

const ADMIN_ACTIONS = {
  listUsers: listUsers,
  setUserStatus: setUserStatus,
  setUserRole: setUserRole,
  deleteUser: deleteUser,
};

function route_(action, p, token) {
  if (PUBLIC_ACTIONS[action]) return PUBLIC_ACTIONS[action](p);

  const user = auth_(token);
  if (USER_ACTIONS[action]) return USER_ACTIONS[action](p, user, token);
  if (ADMIN_ACTIONS[action]) {
    if (user.role !== 'admin') throw new Error('관리자 권한이 필요합니다.');
    return ADMIN_ACTIONS[action](p, user);
  }
  throw new Error('알 수 없는 요청입니다: ' + action);
}

/* =========================================================
 * 인증 / 회원
 * ======================================================= */

function register(p) {
  const email = normEmail_(p.email);
  const name = String(p.name || '').trim();
  const pw = String(p.password || '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('올바른 이메일을 입력하세요.');
  if (!name || name.length > 30) throw new Error('이름을 1~30자로 입력하세요.');
  if (pw.length < 8) throw new Error('비밀번호는 8자 이상이어야 합니다.');

  return withLock_(function () {
    const users = rows_('Users');
    if (users.some(function (u) { return normEmail_(u.email) === email; })) {
      throw new Error('이미 가입된 이메일입니다.');
    }
    const isFirst = users.length === 0;
    const salt = Utilities.getUuid();
    insert_('Users', {
      id: uid_(),
      email: email,
      name: name,
      pwHash: hash_(pw, salt),
      salt: salt,
      role: isFirst ? 'admin' : 'user',
      status: isFirst ? 'approved' : 'pending',
      createdAt: now_(),
      approvedAt: isFirst ? now_() : '',
    });
    return {
      status: isFirst ? 'approved' : 'pending',
      message: isFirst
        ? '첫 번째 가입자로 관리자 계정이 생성되었습니다. 바로 로그인하세요.'
        : '가입 신청이 완료되었습니다. 관리자 승인 후 로그인할 수 있습니다.',
    };
  });
}

function login(p) {
  const email = normEmail_(p.email);
  const pw = String(p.password || '');
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + email;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= CONFIG.MAX_LOGIN_FAILS) {
    throw new Error('로그인 실패가 너무 많습니다. ' + CONFIG.LOCK_MINUTES + '분 후 다시 시도하세요.');
  }

  const u = rows_('Users').filter(function (r) { return normEmail_(r.email) === email; })[0];
  if (!u || hash_(pw, String(u.salt)) !== String(u.pwHash)) {
    cache.put(failKey, String(fails + 1), CONFIG.LOCK_MINUTES * 60);
    throw new Error('이메일 또는 비밀번호가 올바르지 않습니다.');
  }
  cache.remove(failKey);

  if (u.status === 'pending') throw new Error('관리자 승인 대기 중입니다. 승인 후 로그인할 수 있습니다.');
  if (u.status === 'rejected') throw new Error('가입이 거절된 계정입니다. 관리자에게 문의하세요.');
  if (u.status !== 'approved') throw new Error('로그인할 수 없는 계정입니다.');

  const token = 't' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  withLock_(function () {
    const nowMs = Date.now();
    removeWhere_('Sessions', function (s) { return Number(s.expiresAt) < nowMs; });
    insert_('Sessions', {
      token: token,
      userId: u.id,
      expiresAt: nowMs + CONFIG.SESSION_DAYS * 24 * 60 * 60 * 1000,
    });
  });
  return { token: token, user: publicUser_(u) };
}

function me(p, user) {
  return publicUser_(user);
}

function logout(p, user, token) {
  withLock_(function () {
    removeWhere_('Sessions', function (s) { return s.token === token; });
  });
  return true;
}

function changePassword(p, user) {
  const cur = String(p.current || '');
  const next = String(p.next || '');
  if (hash_(cur, user.salt) !== user.pwHash) throw new Error('현재 비밀번호가 올바르지 않습니다.');
  if (next.length < 8) throw new Error('새 비밀번호는 8자 이상이어야 합니다.');
  return withLock_(function () {
    const u = findRow_('Users', function (r) { return r.id === user.id; });
    u.salt = Utilities.getUuid();
    u.pwHash = hash_(next, u.salt);
    update_('Users', u);
    return true;
  });
}

function auth_(token) {
  if (!token) throw authError_('로그인이 필요합니다.');
  const s = rows_('Sessions').filter(function (r) { return r.token === token; })[0];
  if (!s || Number(s.expiresAt) < Date.now()) throw authError_('세션이 만료되었습니다. 다시 로그인하세요.');
  const u = rows_('Users').filter(function (r) { return r.id === s.userId; })[0];
  if (!u || u.status !== 'approved') throw authError_('접근 권한이 없습니다.');
  return u;
}

function authError_(msg) {
  const e = new Error(msg);
  e.code = 'AUTH';
  return e;
}

function publicUser_(u) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    status: u.status,
    createdAt: str_(u.createdAt),
    approvedAt: str_(u.approvedAt),
  };
}

/* =========================================================
 * 관리자
 * ======================================================= */

function listUsers() {
  const order = { pending: 0, approved: 1, rejected: 2 };
  return rows_('Users').map(publicUser_).sort(function (a, b) {
    return (order[a.status] - order[b.status]) || b.createdAt.localeCompare(a.createdAt);
  });
}

function setUserStatus(p, admin) {
  const status = String(p.status || '');
  if (['approved', 'rejected', 'pending'].indexOf(status) < 0) throw new Error('잘못된 상태 값입니다.');
  if (p.userId === admin.id) throw new Error('본인 계정의 상태는 변경할 수 없습니다.');
  return withLock_(function () {
    const u = findRow_('Users', function (r) { return r.id === p.userId; });
    if (!u) throw new Error('사용자를 찾을 수 없습니다.');
    u.status = status;
    u.approvedAt = status === 'approved' ? now_() : '';
    update_('Users', u);
    if (status !== 'approved') {
      removeWhere_('Sessions', function (s) { return s.userId === u.id; });
    }
    return publicUser_(u);
  });
}

function setUserRole(p, admin) {
  const role = String(p.role || '');
  if (['admin', 'user'].indexOf(role) < 0) throw new Error('잘못된 권한 값입니다.');
  if (p.userId === admin.id) throw new Error('본인 계정의 권한은 변경할 수 없습니다.');
  return withLock_(function () {
    const u = findRow_('Users', function (r) { return r.id === p.userId; });
    if (!u) throw new Error('사용자를 찾을 수 없습니다.');
    u.role = role;
    update_('Users', u);
    return publicUser_(u);
  });
}

function deleteUser(p, admin) {
  if (p.userId === admin.id) throw new Error('본인 계정은 삭제할 수 없습니다.');
  return withLock_(function () {
    const n = removeWhere_('Users', function (r) { return r.id === p.userId; });
    if (!n) throw new Error('사용자를 찾을 수 없습니다.');
    removeWhere_('Sessions', function (r) { return r.userId === p.userId; });
    removeWhere_('Transactions', function (r) { return r.userId === p.userId; });
    removeWhere_('Assets', function (r) { return r.userId === p.userId; });
    return true;
  });
}

/* =========================================================
 * 수입/지출
 * ======================================================= */

function txOut_(r) {
  return {
    id: r.id,
    date: str_(r.date, 'yyyy-MM-dd'),
    type: r.type,
    category: String(r.category),
    amount: Number(r.amount) || 0,
    memo: String(r.memo || ''),
  };
}

function listTransactions(p, user) {
  const m = month_(p.month);
  return rows_('Transactions')
    .filter(function (r) { return r.userId === user.id; })
    .map(txOut_)
    .filter(function (t) { return t.date.slice(0, 7) === m; })
    .sort(function (a, b) { return b.date.localeCompare(a.date); });
}

function saveTransaction(p, user) {
  const date = String(p.date || '');
  const type = String(p.type || '');
  const category = String(p.category || '').trim();
  const amount = Number(p.amount);
  const memo = String(p.memo || '').trim().slice(0, 200);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜 형식이 올바르지 않습니다.');
  if (['income', 'expense'].indexOf(type) < 0) throw new Error('구분(수입/지출)을 선택하세요.');
  if (!category || category.length > 30) throw new Error('카테고리를 1~30자로 입력하세요.');
  if (!isFinite(amount) || amount <= 0) throw new Error('금액은 0보다 커야 합니다.');

  return withLock_(function () {
    if (p.id) {
      const r = findRow_('Transactions', function (x) { return x.id === p.id && x.userId === user.id; });
      if (!r) throw new Error('내역을 찾을 수 없습니다.');
      Object.assign(r, { date: date, type: type, category: category, amount: amount, memo: memo });
      update_('Transactions', r);
      return txOut_(r);
    }
    const row = {
      id: uid_(), userId: user.id, date: date, type: type,
      category: category, amount: amount, memo: memo, createdAt: now_(),
    };
    insert_('Transactions', row);
    return txOut_(row);
  });
}

function deleteTransaction(p, user) {
  return withLock_(function () {
    const n = removeWhere_('Transactions', function (r) { return r.id === p.id && r.userId === user.id; });
    if (!n) throw new Error('내역을 찾을 수 없습니다.');
    return true;
  });
}

/* =========================================================
 * 자산 현황 (월별 스냅샷)
 * ======================================================= */

function assetOut_(r) {
  return {
    id: r.id,
    month: str_(r.month, 'yyyy-MM'),
    category: String(r.category),
    name: String(r.name),
    amount: Number(r.amount) || 0,
    memo: String(r.memo || ''),
  };
}

function listAssets(p, user) {
  const m = month_(p.month);
  return rows_('Assets')
    .filter(function (r) { return r.userId === user.id; })
    .map(assetOut_)
    .filter(function (a) { return a.month === m; })
    .sort(function (a, b) { return a.category.localeCompare(b.category) || b.amount - a.amount; });
}

function saveAsset(p, user) {
  const month = month_(p.month);
  const category = String(p.category || '').trim();
  const name = String(p.name || '').trim();
  const amount = Number(p.amount);
  const memo = String(p.memo || '').trim().slice(0, 200);

  if (!category || category.length > 30) throw new Error('자산 분류를 선택하세요.');
  if (!name || name.length > 50) throw new Error('자산명을 1~50자로 입력하세요.');
  if (!isFinite(amount) || amount < 0) throw new Error('금액은 0 이상이어야 합니다.');

  return withLock_(function () {
    if (p.id) {
      const r = findRow_('Assets', function (x) { return x.id === p.id && x.userId === user.id; });
      if (!r) throw new Error('자산을 찾을 수 없습니다.');
      Object.assign(r, { month: month, category: category, name: name, amount: amount, memo: memo });
      update_('Assets', r);
      return assetOut_(r);
    }
    const row = {
      id: uid_(), userId: user.id, month: month, category: category,
      name: name, amount: amount, memo: memo, createdAt: now_(),
    };
    insert_('Assets', row);
    return assetOut_(row);
  });
}

function deleteAsset(p, user) {
  return withLock_(function () {
    const n = removeWhere_('Assets', function (r) { return r.id === p.id && r.userId === user.id; });
    if (!n) throw new Error('자산을 찾을 수 없습니다.');
    return true;
  });
}

/** 전월 자산 목록을 이번 달로 복사 (이번 달이 비어 있을 때만) */
function copyAssets(p, user) {
  const to = month_(p.month);
  const from = shiftMonth_(to, -1);
  return withLock_(function () {
    const mine = rows_('Assets').filter(function (r) { return r.userId === user.id; }).map(assetOut_);
    if (mine.some(function (a) { return a.month === to; })) {
      throw new Error('이번 달 자산 데이터가 이미 있습니다. 비어 있을 때만 불러올 수 있습니다.');
    }
    const src = mine.filter(function (a) { return a.month === from; });
    if (!src.length) throw new Error(from + ' 자산 데이터가 없습니다.');
    insertMany_('Assets', src.map(function (a) {
      return {
        id: uid_(), userId: user.id, month: to, category: a.category,
        name: a.name, amount: a.amount, memo: a.memo, createdAt: now_(),
      };
    }));
    return src.length;
  });
}

/* =========================================================
 * 대시보드 / 분석
 * ======================================================= */

function dashboard(p, user) {
  const m = month_(p.month);
  const pm = shiftMonth_(m, -1);
  const tx = rows_('Transactions').filter(function (r) { return r.userId === user.id; }).map(txOut_);
  const as = rows_('Assets').filter(function (r) { return r.userId === user.id; }).map(assetOut_);

  function sumTx(mm) {
    const o = { income: 0, expense: 0, count: 0, incomeByCat: {}, expenseByCat: {} };
    tx.forEach(function (t) {
      if (t.date.slice(0, 7) !== mm) return;
      o.count++;
      o[t.type] += t.amount;
      const bucket = o[t.type + 'ByCat'];
      bucket[t.category] = (bucket[t.category] || 0) + t.amount;
    });
    o.net = o.income - o.expense;
    o.savingRate = o.income > 0 ? Math.round((o.net / o.income) * 1000) / 10 : null;
    return o;
  }

  function sumAssets(mm) {
    const o = { assets: 0, liabilities: 0, byCat: {}, count: 0 };
    as.forEach(function (a) {
      if (a.month !== mm) return;
      o.count++;
      if (a.category === LIABILITY_CATEGORY) {
        o.liabilities += a.amount;
      } else {
        o.assets += a.amount;
        o.byCat[a.category] = (o.byCat[a.category] || 0) + a.amount;
      }
    });
    o.netWorth = o.assets - o.liabilities;
    return o;
  }

  const trend = [];
  for (let i = -5; i <= 0; i++) {
    const mm = shiftMonth_(m, i);
    const t = sumTx(mm);
    const a = sumAssets(mm);
    trend.push({ month: mm, income: t.income, expense: t.expense, net: t.net, netWorth: a.netWorth, hasAssets: a.count > 0 });
  }

  return {
    month: m,
    prevMonth: pm,
    current: { tx: sumTx(m), assets: sumAssets(m) },
    previous: { tx: sumTx(pm), assets: sumAssets(pm) },
    trend: trend,
  };
}

/* =========================================================
 * 시트 헬퍼
 * ======================================================= */

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    const headers = SHEETS[name];
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    headers.forEach(function (col, i) {
      if (NUMBER_COLUMNS.indexOf(col) < 0) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
    });
  }
  return sh;
}

function rows_(name) {
  const sh = sheet_(name);
  const headers = SHEETS[name];
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, headers.length).getValues().map(function (r, i) {
    const o = { _row: i + 2 };
    headers.forEach(function (h, j) { o[h] = r[j]; });
    return o;
  });
}

function toRow_(name, obj) {
  return SHEETS[name].map(function (h) { return obj[h] === undefined ? '' : obj[h]; });
}

function insert_(name, obj) {
  sheet_(name).appendRow(toRow_(name, obj));
}

function insertMany_(name, objs) {
  if (!objs.length) return;
  const sh = sheet_(name);
  const rows = objs.map(function (o) { return toRow_(name, o); });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}

function findRow_(name, pred) {
  return rows_(name).filter(pred)[0] || null;
}

function update_(name, obj) {
  sheet_(name).getRange(obj._row, 1, 1, SHEETS[name].length).setValues([toRow_(name, obj)]);
}

/** 조건에 맞는 행 삭제 (아래에서 위로 삭제하여 행 번호 밀림 방지). 삭제된 개수 반환 */
function removeWhere_(name, pred) {
  const sh = sheet_(name);
  const targets = rows_(name).filter(pred).map(function (r) { return r._row; }).sort(function (a, b) { return b - a; });
  targets.forEach(function (row) { sh.deleteRow(row); });
  return targets.length;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('서버가 바쁩니다. 잠시 후 다시 시도하세요.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* =========================================================
 * 유틸
 * ======================================================= */

function hash_(pw, salt) {
  let h = salt + ':' + pw;
  for (let i = 0; i < CONFIG.HASH_ROUNDS; i++) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8);
    h = bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  }
  return h;
}

function uid_() {
  // 문자 접두어: 숫자만으로 된 ID가 스프레드시트에서 숫자로 바뀌는 것을 방지
  return 'x' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
}

function now_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
}

function normEmail_(v) {
  return String(v || '').trim().toLowerCase();
}

function str_(v, fmt) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), fmt || 'yyyy-MM-dd HH:mm:ss');
  }
  return v === null || v === undefined ? '' : String(v);
}

function month_(v) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}$/.test(s)) throw new Error('월 형식(YYYY-MM)이 올바르지 않습니다.');
  return s;
}

function shiftMonth_(m, delta) {
  const parts = m.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1 + delta, 1);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
}

/** (선택) 편집기에서 한 번 실행하면 시트 4개를 미리 만들어 둡니다. */
function setup() {
  Object.keys(SHEETS).forEach(sheet_);
}
