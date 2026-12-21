import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class DocumentoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<DocumentoId> {
    if (value) {
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<DocumentoId>('Invalid UUID for DocumentoId');
      return Result.ok<DocumentoId>(new DocumentoId(value));
    }
    return Result.ok<DocumentoId>(new DocumentoId(SharedUUID.create().getValue()));
  }
}
