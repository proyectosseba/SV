import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class CuentaId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CuentaId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<CuentaId>('Invalid UUID for CuentaId');
      return Result.ok<CuentaId>(new CuentaId(value));
    }
    return Result.ok<CuentaId>(new CuentaId(SharedUUID.create().getValue()));
  }
}
