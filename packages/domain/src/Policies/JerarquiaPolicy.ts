import { CuentaContable } from '../Aggregates/CuentaContable';
import { TipoCuenta } from '../Enums/TipoCuenta';

export class JerarquiaPolicy {
  public static isValidPadre(hija: CuentaContable, padre: CuentaContable): boolean {
    if (padre.props.tipo === TipoCuenta.AUXILIAR) return false;
    return true;
  }
}
