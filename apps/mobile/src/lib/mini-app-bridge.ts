export interface BridgeRequest {
  type: 'SUPERAPP_BRIDGE_REQ';
  requestId: string;
  method: 'getAuthUser' | 'getWalletBalance' | 'requestPayment';
  payload?: Record<string, unknown>;
}

export interface BridgeResponse {
  type: 'SUPERAPP_BRIDGE_RES';
  requestId: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

/**
 * Injected into every sandboxed Mini App (both Web iframe and Native WebView).
 * Exposes `window.SuperApp` Promises without ever giving the Mini App access to JWTs or host storage.
 */
export const BRIDGE_BOOTSTRAP_JS = `
(function () {
  if (window.SuperApp) return;
  const pending = new Map();
  let seq = 0;

  function sendToHost(msg) {
    const raw = JSON.stringify(msg);
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(raw);
    } else if (window.parent) {
      window.parent.postMessage(raw, '*');
    }
  }

  function handleReply(raw) {
    try {
      const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!msg || msg.type !== 'SUPERAPP_BRIDGE_RES') return;
      const entry = pending.get(msg.requestId);
      if (!entry) return;
      pending.delete(msg.requestId);
      if (msg.ok) entry.resolve(msg.data);
      else entry.reject(new Error(msg.error || 'Bridge call rejected'));
    } catch (_) {}
  }

  window.addEventListener('message', function (e) { handleReply(e.data); });
  document.addEventListener('message', function (e) { handleReply(e.data); });

  function invoke(method, payload) {
    return new Promise(function (resolve, reject) {
      const requestId = 'req_' + Date.now() + '_' + (++seq);
      pending.set(requestId, { resolve, reject });
      sendToHost({ type: 'SUPERAPP_BRIDGE_REQ', requestId, method, payload });
    });
  }

  window.SuperApp = {
    getAuthUser: function () { return invoke('getAuthUser'); },
    getWalletBalance: function () { return invoke('getWalletBalance'); },
    requestPayment: function (params) { return invoke('requestPayment', params); }
  };

  window.dispatchEvent(new Event('superapp-bridge-ready'));
})();
`;