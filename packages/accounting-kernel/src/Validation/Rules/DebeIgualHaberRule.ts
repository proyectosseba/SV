import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class DebeIgualHaberRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    let totalDebe = 0;
    let totalHaber = 0;

    for (const mov of context.asiento.movimientos) {
      totalDebe += mov.props.debe.amount.getAmount();
      totalHaber += mov.props.haber.amount.getAmount();
    }

    if (totalDebe !== totalHaber) {
      return Result.fail<void>('El asiento esta descuadrado: DEBE != HABER');
    }
    return Result.ok<void>();
  }
}
