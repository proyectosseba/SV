import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class EmpresaId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<EmpresaId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<EmpresaId>('Invalid UUID for EmpresaId');
      return Result.ok<EmpresaId>(new EmpresaId(value));
    }
    return Result.ok<EmpresaId>(new EmpresaId(SharedUUID.create().getValue()));
  }
}
