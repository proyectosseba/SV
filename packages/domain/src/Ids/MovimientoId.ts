import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class MovimientoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<MovimientoId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<MovimientoId>('Invalid UUID for MovimientoId');
      return Result.ok<MovimientoId>(new MovimientoId(value));
    }
    return Result.ok<MovimientoId>(new MovimientoId(SharedUUID.create().getValue()));
  }
}
