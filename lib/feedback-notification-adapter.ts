/** External delivery is a reserved integration point. Production has no transport. */
export type FeedbackNotificationEnvelope = {requestId: string; event: 'created' | 'updated'};
export type FeedbackNotificationTransport = (message: FeedbackNotificationEnvelope) => Promise<void>;
export function createWecomFeedbackAdapter(config: {enabled: boolean} = {enabled: false}, transport?: FeedbackNotificationTransport) {
  return {
    async deliver(message: FeedbackNotificationEnvelope): Promise<'disabled' | 'unconfigured' | 'delivered' | 'failed'> {
      if (!config.enabled) return 'disabled';
      if (!transport) return 'unconfigured';
      try {
        // Pass a minimal envelope, never employee text, attachments or credentials.
        await transport({requestId: message.requestId, event: message.event});
        return 'delivered';
      } catch { return 'failed'; }
    },
  };
}
