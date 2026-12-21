import { DomainEvent } from '../Core/DomainEvent';
import { UUID as SharedUUID } from '@sv/shared';

export abstract class BusinessEvent<TPayload = any> implements DomainEvent<TPayload> {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly occurredAt: Date;
  public readonly correlationId: string;
  public readonly version: number;
  public readonly payload: TPayload;

  protected constructor(aggregateId: string, payload: TPayload, version: number = 1, correlationId?: string) {
    this.eventId = SharedUUID.create().getValue();
    this.aggregateId = aggregateId;
    this.occurredAt = new Date();
    this.correlationId = correlationId || SharedUUID.create().getValue();
    this.version = version;
    this.payload = payload;
  }
}
