import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';
import { EstadoCuenta } from '../Enums/EstadoCuenta';

export class CuentaPuedeRecibirMovimientoSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.estado === EstadoCuenta.ACTIVA && candidate.props.esImputable;
  }
}
