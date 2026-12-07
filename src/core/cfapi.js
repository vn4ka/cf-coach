/*
 * Minimal Codeforces API client with request serialization.
 *
 * Codeforces asks clients to send at most one API request per two seconds,
 * so all calls go through a queue with a configurable minimum interval.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CFCoachApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const API_BASE = 'https://codeforces.com/api/';

  class CFError extends Error {
    constructor(message, code, status) {
      super(message);
      this.name = 'CFError';
      this.code = code || 'CF_ERROR';
      this.status = status || 0;
    }
  }

  function friendlyComment(comment, method) {
    const text = String(comment || '').trim();
    if (/call limit exceeded/i.test(text)) {
      return 'Codeforces просит не частить: слишком много запросов к API. Подожди пару секунд и повтори.';
    }
    if (/handle.*not found|user with handle/i.test(text)) {
      return 'Пользователь с таким хэндлом не найден. Проверь написание.';
    }
    if (/user.status:.*not found/i.test(text)) {
      return 'Не удалось получить посылки этого пользователя.';
    }
    if (/failed/i.test(text)) {
      return 'Codeforces временно не отдал данные. Попробуй ещё раз.';
    }
    if (text) return text;
    return 'Codeforces API вернул ошибку' + (method ? ' (' + method + ')' : '') + '.';
  }

  class CFClient {
    constructor(options) {
      const opts = options || {};
      this.minIntervalMs = Number(opts.minIntervalMs) || 2100;
      this._fetch = opts.fetchImpl || null;
      this._lastRequestAt = 0;
      this._chain = Promise.resolve();
    }

    _sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    /**
     * Queue an API call. Rejections never poison the queue.
     */
    request(method, params) {
      const self = this;
      const run = async function () {
        const wait = self._lastRequestAt + self.minIntervalMs - Date.now();
        if (wait > 0) await self._sleep(wait);
        self._lastRequestAt = Date.now();

        const url = new URL(API_BASE + method);
        const query = params || {};
        for (const key of Object.keys(query)) {
          const value = query[key];
          if (value !== undefined && value !== null && value !== '') {
            url.searchParams.set(key, String(value));
          }
        }

        const fetchImpl = self._fetch || (typeof fetch === 'function' ? fetch : null);
        if (!fetchImpl) throw new CFError('Fetch недоступен в этом окружении.', 'NO_FETCH');

        let response;
        try {
          response = await fetchImpl(url.toString(), {
            credentials: 'omit',
            cache: 'no-store',
            headers: { Accept: 'application/json' },
          });
        } catch (e) {
          throw new CFError(
            'Нет соединения с Codeforces. Проверь интернет или VPN.',
            'NETWORK'
          );
        }

        if (!response.ok) {
          throw new CFError(
            'Codeforces ответил кодом ' + response.status + '. Попробуй позже.',
            'HTTP',
            response.status
          );
        }

        let data;
        try {
          data = await response.json();
        } catch (e) {
          throw new CFError('Не удалось разобрать ответ Codeforces API.', 'PARSE');
        }
        if (!data || data.status !== 'OK') {
          const comment = data && data.comment;
          throw new CFError(friendlyComment(comment, method), comment || 'API_ERROR');
        }
        return data.result;
      };

      const next = this._chain.then(run, run);
      this._chain = next.then(
        function () {},
        function () {}
      );
      return next;
    }

    async userInfo(handle) {
      const result = await this.request('user.info', { handles: handle });
      if (!result || !result.length) {
        throw new CFError('Пользователь не найден.', 'NOT_FOUND');
      }
      return result[0];
    }

    userStatus(handle, options) {
      const opts = options || {};
      return this.request('user.status', {
        handle: handle,
        from: opts.from || 1,
        count: opts.count || 10000,
      });
    }

    problemsetProblems() {
      return this.request('problemset.problems');
    }
  }

  return { CFClient, CFError, API_BASE };
});
