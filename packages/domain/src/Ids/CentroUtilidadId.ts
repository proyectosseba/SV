import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class CentroUtilidadId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CentroUtilidadId> {
    if (value) return Result.ok<CentroUtilidadId>(new CentroUtilidadId(value));
    return Result.ok<CentroUtilidadId>(new CentroUtilidadId(SharedUUID.create().getValue()));
  }
}
