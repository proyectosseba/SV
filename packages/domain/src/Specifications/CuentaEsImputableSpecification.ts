import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaEsImputableSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.esImputable;
  }
}
