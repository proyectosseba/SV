import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';
import { EstadoCuenta } from '../Enums/EstadoCuenta';

export class CuentaActivaSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.estado === EstadoCuenta.ACTIVA;
  }
}
