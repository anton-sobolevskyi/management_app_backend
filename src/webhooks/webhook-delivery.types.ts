export type WebhookDeliveryJob = {
  url: string;
  secret: string;
  body: string;
  deliveryId: string;
  projectId: string;
  action: string;
};

export const WEBHOOK_QUEUE_NAME = 'webhooks';
