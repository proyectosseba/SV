import { Specification } from '../Core/Specification';
import { PeriodoContable } from '../Aggregates/PeriodoContable';
import { EstadoPeriodo } from '../Enums/EstadoPeriodo';

export class PeriodoAbiertoSpecification implements Specification<PeriodoContable> {
  isSatisfiedBy(candidate: PeriodoContable): boolean {
    return candidate.estado === EstadoPeriodo.ABIERTO;
  }
}
