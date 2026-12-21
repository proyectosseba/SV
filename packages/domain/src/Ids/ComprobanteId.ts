import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class ComprobanteId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<ComprobanteId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<ComprobanteId>('Invalid UUID for ComprobanteId');
      return Result.ok<ComprobanteId>(new ComprobanteId(value));
    }
    return Result.ok<ComprobanteId>(new ComprobanteId(SharedUUID.create().getValue()));
  }
}
