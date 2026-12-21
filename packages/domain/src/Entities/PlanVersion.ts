import { Entity } from '../Core/Entity';
import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';
import { Version } from '../Primitives/Version';
import { PlanVersionEstado } from '../Enums/PlanVersionEstado';
import { UsuarioId } from '../Ids/UsuarioId';

export class PlanVersionId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<PlanVersionId> {
    if (value) return Result.ok<PlanVersionId>(new PlanVersionId(value));
    return Result.ok<PlanVersionId>(new PlanVersionId(SharedUUID.create().getValue()));
  }
}

interface PlanVersionProps {
  versionNumber: Version;
  validFrom: Date;
  validTo: Date | null;
  createdBy: UsuarioId;
  createdAt: Date;
  estado: PlanVersionEstado;
}

export class PlanVersion extends Entity<PlanVersionId> {
  private _props: PlanVersionProps;

  private constructor(id: PlanVersionId, props: PlanVersionProps) {
    super(id);
    this._props = props;
  }

  get props(): PlanVersionProps { return this._props; }

  public static create(id: PlanVersionId, props: PlanVersionProps): Result<PlanVersion> {
    return Result.ok<PlanVersion>(new PlanVersion(id, props));
  }
}
