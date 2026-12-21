import { Specification } from '../Core/Specification';
import { AccountingPeriod } from '../Aggregates/AccountingPeriod';
import { PeriodoEstado } from '../Enums/PeriodoEstado';

export class PeriodoDisponibleSpecification implements Specification<AccountingPeriod> {
  isSatisfiedBy(candidate: AccountingPeriod): boolean {
    return candidate.props.estado === PeriodoEstado.OPEN || candidate.props.estado === PeriodoEstado.REOPENED;
  }
}
