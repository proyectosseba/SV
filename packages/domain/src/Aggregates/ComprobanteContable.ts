import { AggregateRoot } from '../Core/AggregateRoot';
import { ComprobanteId } from '../Ids/ComprobanteId';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export class ComprobanteContable extends AggregateRoot<ComprobanteId> {
  private constructor(id: ComprobanteId, audit: AuditMetadata) {
    super(id);
    this._audit = audit;
  }

  public static create(id: ComprobanteId, audit: AuditMetadata): Result<ComprobanteContable> {
    return Result.ok<ComprobanteContable>(new ComprobanteContable(id, audit));
  }
}
