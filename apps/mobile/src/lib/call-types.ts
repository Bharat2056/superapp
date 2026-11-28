export type CallType = 'VOICE' | 'VIDEO';

export interface OutgoingCallRequest {
  callId: string;
  callType: CallType;
}

export interface CallOverlayProps {
  conversationId: string;
  currentUserId: string;
  peerName: string;
  outgoingRequest: OutgoingCallRequest | null;
  onCallEnded: () => void;
}