import { Entity } from '../Core/Entity';
import { MovimientoId } from '../Ids/MovimientoId';
import { CuentaId } from '../Ids/CuentaId';
import { CentroCostoId } from '../Ids/CentroCostoId';
import { CentroUtilidadId } from '../Ids/CentroUtilidadId';
import { Debe } from '../ValueObjects/Debe';
import { Haber } from '../ValueObjects/Haber';
import { Glosa } from '../ValueObjects/Glosa';
import { CurrencyCode } from '../ValueObjects/CurrencyCode';
import { TipoCambio } from '../ValueObjects/TipoCambio';
import { Secuencia } from '../ValueObjects/Secuencia';
import { MovimientoEstado } from '../Enums/MovimientoEstado';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

interface MovimientoContableProps {
  cuentaId: CuentaId;
  debe: Debe;
  haber: Haber;
  glosa: Glosa;
  centroCostoId: CentroCostoId | null;
  centroUtilidadId: CentroUtilidadId | null;
  currencyCode: CurrencyCode;
  tipoCambio: TipoCambio;
  documentoReferencia: string;
  fechaMovimiento: Date;
  secuencia: Secuencia;
  estado: MovimientoEstado;
  audit: AuditMetadata;
}

export class MovimientoContable extends Entity<MovimientoId> {
  private _props: MovimientoContableProps;

  private constructor(id: MovimientoId, props: MovimientoContableProps) {
    super(id);
    this._props = props;
  }

  get props(): MovimientoContableProps { return this._props; }

  public static create(id: MovimientoId, props: MovimientoContableProps): Result<MovimientoContable> {
    return Result.ok<MovimientoContable>(new MovimientoContable(id, props));
  }
}
