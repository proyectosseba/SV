import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class UsuarioId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<UsuarioId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<UsuarioId>('Invalid UUID for UsuarioId');
      return Result.ok<UsuarioId>(new UsuarioId(value));
    }
    return Result.ok<UsuarioId>(new UsuarioId(SharedUUID.create().getValue()));
  }
}
