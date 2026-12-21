import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaConciliableSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.restriccionesAvanzadas.esConciliable;
  }
}
