import { useRef, type ComponentType } from 'react';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewProps,
} from 'react-native-webview';
import {
  BRIDGE_BOOTSTRAP_JS,
  type BridgeRequest,
  type BridgeResponse,
} from '../lib/mini-app-bridge';

const NativeWebView = WebView as unknown as ComponentType<
  WebViewProps & { ref?: React.Ref<WebView> }
>;

interface Props {
  html: string;
  onBridgeRequest: (req: BridgeRequest) => Promise<unknown>;
}

export function MiniAppHost({ html, onBridgeRequest }: Props) {
  const webViewRef = useRef<WebView>(null);

  const handleMessage = async (event: WebViewMessageEvent) => {
    let parsed: BridgeRequest;
    try {
      parsed = JSON.parse(event.nativeEvent.data) as BridgeRequest;
    } catch {
      return;
    }
    if (parsed?.type !== 'SUPERAPP_BRIDGE_REQ') return;

    let reply: BridgeResponse;
    try {
      const data = await onBridgeRequest(parsed);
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

    const payload = JSON.stringify(JSON.stringify(reply));
    webViewRef.current?.injectJavaScript(
      `window.postMessage(${payload}, '*'); true;`,
    );
  };

  return (
    <NativeWebView
      ref={webViewRef}
      originWhitelist={['*']}
      source={{ html }}
      injectedJavaScriptBeforeContentLoaded={BRIDGE_BOOTSTRAP_JS}
      onMessage={handleMessage}
      style={{ flex: 1 }}
    />
  );
}