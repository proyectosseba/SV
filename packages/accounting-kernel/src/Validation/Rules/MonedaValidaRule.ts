import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class MonedaValidaRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && cuenta.props.monedaBase !== mov.props.currencyCode.value && !cuenta.props.aceptaMonedaExtranjera) {
        return Result.fail<void>(`La cuenta ${cuenta.props.codigo.value} no acepta moneda extranjera`);
      }
      if (!context.monedas.has(mov.props.currencyCode.value)) {
        return Result.fail<void>(`La moneda ${mov.props.currencyCode.value} no es válida en el sistema`);
      }
    }
    return Result.ok<void>();
  }
}
