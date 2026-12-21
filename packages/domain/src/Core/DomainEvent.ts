export interface DomainEvent<TPayload = any> {
  readonly eventId: string;
  readonly aggregateId: string;
  readonly occurredAt: Date;
  readonly correlationId: string;
  readonly version: number;
  readonly payload: TPayload;
}
