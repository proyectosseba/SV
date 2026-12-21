import { PeriodoContable } from '../Aggregates/PeriodoContable';
import { EstadoPeriodo } from '../Enums/EstadoPeriodo';

export class PeriodoPolicy {
  public static puedeCerrar(periodo: PeriodoContable): boolean {
    return periodo.estado === EstadoPeriodo.ABIERTO;
  }
}
