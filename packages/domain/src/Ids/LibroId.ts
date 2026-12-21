import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class LibroId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<LibroId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<LibroId>('Invalid UUID for LibroId');
      return Result.ok<LibroId>(new LibroId(value));
    }
    return Result.ok<LibroId>(new LibroId(SharedUUID.create().getValue()));
  }
}
