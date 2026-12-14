/* ============================================================
   STEM Robotic — realtime-sync.js
   Kết nối Server-Sent Events (/api/realtime/events) tự động đồng bộ UI
   giữa Giáo viên <-> Học sinh <-> Admin không cần F5 tải lại trang.
   ============================================================ */
(function () {
  'use strict';

  window.initRealtimeSync = function initRealtimeSync(onEvent) {
    if (typeof EventSource === 'undefined' || typeof onEvent !== 'function') return null;

    let es = null;
    let closedByPage = false;
    const debounceTimers = new Map();

    function dispatchDebounced(evt) {
      const key = evt && evt.type ? evt.type : 'sync';
      if (debounceTimers.has(key)) {
        clearTimeout(debounceTimers.get(key));
      }
      const timer = setTimeout(() => {
        debounceTimers.delete(key);
        try {
          onEvent(evt);
        } catch (err) {
          console.warn('[RealtimeSync] Handler error:', err);
        }
      }, 150);
      debounceTimers.set(key, timer);
    }

    function connect() {
      if (closedByPage) return;
      es = new EventSource('/api/realtime/events');

      es.addEventListener('sync', (e) => {
        try {
          const parsed = JSON.parse(e.data || '{}');
          dispatchDebounced(parsed);
        } catch (err) {
          console.warn('[RealtimeSync] Invalid payload:', err);
        }
      });

      es.onerror = () => {
        if (closedByPage) return;
        if (es && es.readyState === EventSource.CLOSED) {
          setTimeout(connect, 3000);
        }
      };
    }

    connect();

    window.addEventListener('beforeunload', () => {
      closedByPage = true;
      if (es) es.close();
    });

    return {
      close: () => {
        closedByPage = true;
        if (es) es.close();
      }
    };
  };
})();
