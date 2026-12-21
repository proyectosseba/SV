import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class PeriodoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<PeriodoId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<PeriodoId>('Invalid UUID for PeriodoId');
      return Result.ok<PeriodoId>(new PeriodoId(value));
    }
    return Result.ok<PeriodoId>(new PeriodoId(SharedUUID.create().getValue()));
  }
}
