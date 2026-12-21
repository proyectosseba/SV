import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class TenantId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<TenantId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<TenantId>('Invalid UUID for TenantId');
      return Result.ok<TenantId>(new TenantId(value));
    }
    return Result.ok<TenantId>(new TenantId(SharedUUID.create().getValue()));
  }
}
