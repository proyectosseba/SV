import { AggregateRoot } from '../Core/AggregateRoot';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { CodigoCuenta } from '../ValueObjects/CodigoCuenta';
import { NombreBase } from '../ValueObjects/NombreBase';
import { NaturalezaCuenta } from '../Enums/NaturalezaCuenta';
import { NormalBalance } from '../Enums/NormalBalance';
import { ClasificacionCuenta } from '../Enums/ClasificacionCuenta';
import { TipoCuenta } from '../Enums/TipoCuenta';
import { EstadoCuenta } from '../Enums/EstadoCuenta';
import { AccountingStandard } from '../Enums/AccountingStandard';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { CuentaCreada } from '../Events/CuentaCreada';
import { Result } from '@sv/shared';

class NombreCuenta extends NombreBase {
  private constructor(value: string) { super({ value }); }
  public static create(value: string): Result<NombreCuenta> {
    const valid = this.validate(value, 200);
    if (valid.isFailure) return Result.fail<NombreCuenta>(valid.error as string);
    return Result.ok<NombreCuenta>(new NombreCuenta(valid.getValue()));
  }
}

interface RestriccionesAvanzadas {
  permiteManual: boolean;
  permiteAutomatico: boolean;
  esCuentaSistema: boolean;
  esCuentaControl: boolean;
  esCuentaTemporal: boolean;
  esCuentaCierre: boolean;
  esCuentaResultado: boolean;
  esCuentaBalance: boolean;
  esConciliable: boolean;
  permiteAjustes: boolean;
  permiteReversion: boolean;
}

interface CuentaProps {
  planId: PlanCuentaId;
  codigo: CodigoCuenta;
  nombre: NombreCuenta;
  descripcion: string;
  naturaleza: NaturalezaCuenta;
  normalBalance: NormalBalance;
  clasificacion: ClasificacionCuenta;
  tipo: TipoCuenta;
  nivel: number;
  cuentaPadre: CuentaId | null;
  esImputable: boolean;
  permiteSaldo: boolean;
  estado: EstadoCuenta;
  monedaBase: string;
  standard: AccountingStandard;
  restriccionesAvanzadas: RestriccionesAvanzadas;
}

export class CuentaContable extends AggregateRoot<CuentaId> {
  private _props: CuentaProps;

  private constructor(id: CuentaId, props: CuentaProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): CuentaProps { return this._props; }

  public static create(id: CuentaId, props: CuentaProps, audit: AuditMetadata): Result<CuentaContable> {
    const cuenta = new CuentaContable(id, props, audit);
    cuenta.addDomainEvent(new CuentaCreada(id, props.planId));
    return Result.ok<CuentaContable>(cuenta);
  }
}
