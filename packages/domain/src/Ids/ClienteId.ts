import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class ClienteId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<ClienteId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<ClienteId>('Invalid UUID for ClienteId');
      return Result.ok<ClienteId>(new ClienteId(value));
    }
    return Result.ok<ClienteId>(new ClienteId(SharedUUID.create().getValue()));
  }
}
