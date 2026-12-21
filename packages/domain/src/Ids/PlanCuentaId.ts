import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class PlanCuentaId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<PlanCuentaId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<PlanCuentaId>('Invalid UUID for PlanCuentaId');
      return Result.ok<PlanCuentaId>(new PlanCuentaId(value));
    }
    return Result.ok<PlanCuentaId>(new PlanCuentaId(SharedUUID.create().getValue()));
  }
}
