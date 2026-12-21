import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class FacturaId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<FacturaId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<FacturaId>('Invalid UUID for FacturaId');
      return Result.ok<FacturaId>(new FacturaId(value));
    }
    return Result.ok<FacturaId>(new FacturaId(SharedUUID.create().getValue()));
  }
}
