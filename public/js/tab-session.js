/**
 * tab-session.js
 * Giữ ngữ cảnh vai trò riêng biệt theo từng tab trình duyệt khi mở song song nhiều vai trò
 * (Admin / Giáo viên / Học sinh) trên cùng một trình duyệt.
 */
(function () {
  const pageRole = window.__PAGE_ROLE__;
  if (!pageRole || typeof window.fetch !== 'function') return;

  const origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    let urlStr = '';
    if (typeof input === 'string') {
      urlStr = input;
    } else if (input && typeof input.url === 'string') {
      urlStr = input.url;
    }

    const isSameOriginApi =
      urlStr.startsWith('/api/') ||
      urlStr.startsWith(window.location.origin + '/api/');

    if (!isSameOriginApi) {
      return origFetch(input, init);
    }

    const opts = init ? Object.assign({}, init) : {};
    const headers = new Headers(
      opts.headers || (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined) || {}
    );
    if (!headers.has('x-tab-role')) {
      headers.set('x-tab-role', encodeURIComponent(pageRole));
    }
    opts.headers = headers;
    return origFetch(input, opts);
  };
})();
