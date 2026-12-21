import { MontoContable } from './MontoContable';
import { Money, Result } from '@sv/shared';

export class Haber extends MontoContable {
  private constructor(amount: Money) { super({ amount }); }
  
  public static create(amount: Money): Result<Haber> {
    if (amount.getAmount() < 0) return Result.fail<Haber>('El HABER no puede ser negativo');
    return Result.ok<Haber>(new Haber(amount));
  }
}
