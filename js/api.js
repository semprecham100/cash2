// Apps Script 백엔드 호출 래퍼
// Content-Type 을 text/plain 으로 보내야 CORS preflight(OPTIONS) 없이 호출됩니다.
(function () {
  const TOKEN_KEY = 'pam_token';

  const store = {
    get() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(TOKEN_KEY, v); } catch (e) { /* ignore */ } },
    clear() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } },
  };

  class ApiError extends Error {
    constructor(message, code) { super(message); this.code = code || ''; }
  }

  async function call(action, payload) {
    const url = window.APP_CONFIG && window.APP_CONFIG.API_URL;
    if (!url || url.indexOf('http') !== 0) {
      throw new ApiError('js/config.js 에 Apps Script 웹 앱 URL을 설정하세요.');
    }
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, payload: payload || {}, token: store.get() }),
      });
    } catch (e) {
      throw new ApiError('서버에 연결할 수 없습니다. 네트워크 또는 API URL을 확인하세요.');
    }
    let body;
    try { body = await res.json(); } catch (e) { throw new ApiError('서버 응답을 해석할 수 없습니다.'); }
    if (!body.ok) {
      if (body.code === 'AUTH') store.clear();
      throw new ApiError(body.error || '요청이 실패했습니다.', body.code);
    }
    return body.data;
  }

  window.Api = { call, token: store, ApiError };
})();
