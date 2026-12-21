import { MontoContable } from './MontoContable';
import { Money, Result } from '@sv/shared';

export class Debe extends MontoContable {
  private constructor(amount: Money) { super({ amount }); }
  
  public static create(amount: Money): Result<Debe> {
    if (amount.getAmount() < 0) return Result.fail<Debe>('El DEBE no puede ser negativo');
    return Result.ok<Debe>(new Debe(amount));
  }
}
