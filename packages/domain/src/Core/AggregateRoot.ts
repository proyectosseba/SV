import { Entity } from './Entity';
import { DomainEvent } from './DomainEvent';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export abstract class AggregateRoot<TId> extends Entity<TId> {
  private _domainEvents: DomainEvent[] = [];
  protected _audit: AuditMetadata | null = null;

  get domainEvents(): DomainEvent[] {
    return this._domainEvents;
  }
  
  get audit(): AuditMetadata | null {
    return this._audit;
  }

  // Flattened getters as requested
  get version(): number | undefined { return this._audit?.version.value; }
  get tenantId(): string | undefined { return this._audit?.tenantId.value; }
  get correlationId(): string | undefined { return this._audit?.correlationId.value; }
  get createdAt(): Date | undefined { return this._audit?.createdAt; }
  get updatedAt(): Date | undefined { return this._audit?.updatedAt; }

  protected addDomainEvent(domainEvent: DomainEvent): void {
    this._domainEvents.push(domainEvent);
  }
  
  public clearEvents(): void {
    this._domainEvents = [];
  }
  
  protected updateAudit(updatedBy: any = null): Result<void> {
    if (!this._audit) return Result.fail<void>('Audit metadata not initialized');
    const updateResult = this._audit.update(updatedBy);
    if (updateResult.isFailure) return Result.fail<void>(updateResult.error as string);
    this._audit = updateResult.getValue();
    return Result.ok<void>();
  }
}
