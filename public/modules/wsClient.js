/**
 * Ticket-based WebSocket connect/reconnect (classic script for index.html).
 */
(function () {
  /**
   * @param {{
   *   getToken: () => string,
   *   onMessage: (message: object) => void,
   *   onForceLogout?: () => void,
   *   setSocket?: (ws: WebSocket | null) => void,
   *   getReconnectDelay?: () => number,
   *   setReconnectDelay?: (ms: number) => void,
   * }} opts
   * @returns {Promise<WebSocket | undefined>}
   */
  async function connectFasterTestWebSocket(opts) {
    const { getToken } = opts;
    const { onMessage } = opts;
    const onForceLogout =
      opts.onForceLogout ||
      function () {
        localStorage.removeItem('authToken');
        localStorage.removeItem('authUser');
        location.replace('/login');
      };
    const setSocket = opts.setSocket || function () {};
    const getReconnectDelay =
      opts.getReconnectDelay ||
      function () {
        return 1000;
      };
    const setReconnectDelay = opts.setReconnectDelay || function () {};

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getToken() || '';
    if (!token) {
      return;
    }

    let reconnectDelay = getReconnectDelay() || 1000;

    let ticket;
    try {
      const res = await fetch('/api/auth/ws-ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      });
      if (res.status === 401 || res.status === 403) {
        onForceLogout();
        return;
      }
      const body = await res.json();
      ticket = body && body.data && body.data.ticket;
      if (!ticket) {
        throw new Error((body && body.error) || 'No ticket');
      }
    } catch (err) {
      console.error('WebSocket ticket failed:', err);
      const delay = reconnectDelay;
      reconnectDelay = Math.min(delay * 2, 30000);
      setReconnectDelay(reconnectDelay);
      setTimeout(() => {
        connectFasterTestWebSocket(opts);
      }, delay);
      return;
    }

    const wsUrl = `${protocol}//${window.location.host}?ticket=${encodeURIComponent(ticket)}`;
    const ws = new WebSocket(wsUrl);
    setSocket(ws);

    ws.onopen = function () {
      console.log('WebSocket connected');
      reconnectDelay = 1000;
      setReconnectDelay(reconnectDelay);
      ws.send(JSON.stringify({ type: 'subscribe' }));
    };

    ws.onmessage = function (event) {
      try {
        const message = JSON.parse(event.data);
        onMessage(message);
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    };

    ws.onerror = function (error) {
      console.error('WebSocket error:', error);
    };

    ws.onclose = function (event) {
      if (event.code === 1008) {
        onForceLogout();
        return;
      }
      const delay = reconnectDelay;
      reconnectDelay = Math.min(delay * 2, 30000);
      setReconnectDelay(reconnectDelay);
      console.log(`WebSocket disconnected, reconnecting in ${delay / 1000}s…`);
      setTimeout(() => {
        connectFasterTestWebSocket(opts);
      }, delay);
    };

    return ws;
  }

  window.connectFasterTestWebSocket = connectFasterTestWebSocket;
})();
