import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class ProveedorId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<ProveedorId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<ProveedorId>('Invalid UUID for ProveedorId');
      return Result.ok<ProveedorId>(new ProveedorId(value));
    }
    return Result.ok<ProveedorId>(new ProveedorId(SharedUUID.create().getValue()));
  }
}
