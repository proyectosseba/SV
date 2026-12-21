import { AggregateRoot } from '../Core/AggregateRoot';
import { PeriodoId } from '../Ids/PeriodoId';
import { EmpresaId } from '../Ids/EmpresaId';
import { EstadoPeriodo } from '../Enums/EstadoPeriodo';
import { PeriodoAbierto } from '../Events/PeriodoAbierto';
import { PeriodoCerrado } from '../Events/PeriodoCerrado';
import { PeriodoErrors } from '../Errors/DomainErrors';
import { Result } from '@sv/shared';

interface PeriodoContableProps {
  empresaId: EmpresaId;
  anio: number;
  mes: number;
  estado: EstadoPeriodo;
}

export class PeriodoContable extends AggregateRoot<PeriodoId> {
  private _empresaId: EmpresaId;
  private _anio: number;
  private _mes: number;
  private _estado: EstadoPeriodo;

  private constructor(id: PeriodoId, props: PeriodoContableProps) {
    super(id);
    this._empresaId = props.empresaId;
    this._anio = props.anio;
    this._mes = props.mes;
    this._estado = props.estado;
  }

  get empresaId(): EmpresaId { return this._empresaId; }
  get anio(): number { return this._anio; }
  get mes(): number { return this._mes; }
  get estado(): EstadoPeriodo { return this._estado; }

  public static create(id: PeriodoId, empresaId: EmpresaId, anio: number, mes: number): Result<PeriodoContable> {
    const periodo = new PeriodoContable(id, { empresaId, anio, mes, estado: EstadoPeriodo.ABIERTO });
    periodo.addDomainEvent(new PeriodoAbierto(id));
    return Result.ok<PeriodoContable>(periodo);
  }

  public cerrar(): Result<void> {
    if (this._estado === EstadoPeriodo.CERRADO) {
      return Result.fail<void>(new PeriodoErrors.PeriodoCerrado().message);
    }
    this._estado = EstadoPeriodo.CERRADO;
    this.addDomainEvent(new PeriodoCerrado(this._id));
    return Result.ok<void>();
  }
}
