import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class AsientoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<AsientoId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<AsientoId>('Invalid UUID for AsientoId');
      return Result.ok<AsientoId>(new AsientoId(value));
    }
    return Result.ok<AsientoId>(new AsientoId(SharedUUID.create().getValue()));
  }
}
