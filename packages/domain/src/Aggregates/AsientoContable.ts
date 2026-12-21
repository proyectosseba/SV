import { AggregateRoot } from '../Core/AggregateRoot';
import { AsientoId } from '../Ids/AsientoId';
import { MovimientoContable } from '../Entities/MovimientoContable';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export class AsientoContable extends AggregateRoot<AsientoId> {
  private _movimientos: MovimientoContable[] = [];

  private constructor(id: AsientoId, audit: AuditMetadata) {
    super(id);
    this._audit = audit;
  }

  get movimientos(): MovimientoContable[] { return this._movimientos; }

  public static create(id: AsientoId, audit: AuditMetadata): Result<AsientoContable> {
    return Result.ok<AsientoContable>(new AsientoContable(id, audit));
  }

  public addMovimiento(movimiento: MovimientoContable): void {
    this._movimientos.push(movimiento);
  }
}
