import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';
import { EstadoCuenta } from '@sv/domain';

export class CuentaActivaRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && cuenta.props.estado !== EstadoCuenta.ACTIVA) {
        return Result.fail<void>(`La cuenta contable ${cuenta.props.codigo.value} está inactiva`);
      }
    }
    return Result.ok<void>();
  }
}
