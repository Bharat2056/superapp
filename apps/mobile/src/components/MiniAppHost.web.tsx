import { useEffect, useMemo, useRef } from 'react';
import {
  BRIDGE_BOOTSTRAP_JS,
  type BridgeRequest,
  type BridgeResponse,
} from '../lib/mini-app-bridge';

interface Props {
  html: string;
  onBridgeRequest: (req: BridgeRequest) => Promise<unknown>;
}

export function MiniAppHost({ html, onBridgeRequest }: Props) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const handlerRef = useRef(onBridgeRequest);
  handlerRef.current = onBridgeRequest;

  const srcDoc = useMemo(() => {
    const injectTag = `<script>${BRIDGE_BOOTSTRAP_JS}</script>`;
    return html.includes('<head>')
      ? html.replace('<head>', `<head>${injectTag}`)
      : `${injectTag}${html}`;
  }, [html]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      let parsed: BridgeRequest;
      try {
        parsed =
          typeof event.data === 'string'
            ? (JSON.parse(event.data) as BridgeRequest)
            : (event.data as BridgeRequest);
      } catch {
        return;
      }

      if (parsed?.type !== 'SUPERAPP_BRIDGE_REQ') return;

      let reply: BridgeResponse;
      try {
        const data = await handlerRef.current(parsed);
        reply = {
          type: 'SUPERAPP_BRIDGE_RES',
          requestId: parsed.requestId,
          ok: true,
          data,
        };
      } catch (err) {
        reply = {
          type: 'SUPERAPP_BRIDGE_RES',
          requestId: parsed.requestId,
          ok: false,
          error: (err as Error).message,
        };
      }

      iframeRef.current?.contentWindow?.postMessage(JSON.stringify(reply), '*');
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return (
    <iframe
      ref={iframeRef}
      title="MiniAppSandbox"
      srcDoc={srcDoc}
      sandbox="allow-scripts"
      style={{ width: '100%', height: '100%', border: 'none', flex: 1 }}
    />
  );
}