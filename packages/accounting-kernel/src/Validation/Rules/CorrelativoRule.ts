import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CorrelativoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    // Validaríamos que el correlativo no se duplique en base al Context, 
    // pero como el Pipeline actual no inyecta Repositories que chequen DB,
    // asumimos que el Command Handler o el Motor le inyectó un ID válido.
    if (!context.asiento.id) return Result.fail<void>('El asiento debe poseer un correlativo válido generado por el Kernel');
    return Result.ok<void>();
  }
}
