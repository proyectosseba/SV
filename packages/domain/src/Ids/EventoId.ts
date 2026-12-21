import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class EventoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<EventoId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<EventoId>('Invalid UUID for EventoId');
      return Result.ok<EventoId>(new EventoId(value));
    }
    return Result.ok<EventoId>(new EventoId(SharedUUID.create().getValue()));
  }
}
