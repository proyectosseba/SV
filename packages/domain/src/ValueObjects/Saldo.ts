import { MontoContable } from './MontoContable';
import { Money, Result } from '@sv/shared';
import { TipoSaldo } from '../Enums/TipoSaldo';

export class Saldo extends MontoContable {
  private constructor(amount: Money) { super({ amount }); }
  
  public static create(amount: Money): Result<Saldo> {
    return Result.ok<Saldo>(new Saldo(amount));
  }
  
  public getTipoSaldo(): TipoSaldo {
    if (this.amount.getAmount() > 0) return TipoSaldo.DEUDOR;
    if (this.amount.getAmount() < 0) return TipoSaldo.ACREEDOR;
    return TipoSaldo.CERO;
  }
}
