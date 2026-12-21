import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class CentroCostoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CentroCostoId> {
    if (value) return Result.ok<CentroCostoId>(new CentroCostoId(value));
    return Result.ok<CentroCostoId>(new CentroCostoId(SharedUUID.create().getValue()));
  }
}
