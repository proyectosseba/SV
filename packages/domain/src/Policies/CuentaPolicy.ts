import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaPolicy {
  public static puedeRecibirAsientos(cuenta: CuentaContable): boolean {
    return cuenta.props.esImputable && cuenta.props.restricciones.aceptaDocumento;
  }
}
