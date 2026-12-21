import { AsientoContable } from '../Aggregates/AsientoContable';
import { AccountingContext } from './AccountingContext';
import { Result } from '@sv/shared';

export interface IAccountingRule {
  validate(asiento: AsientoContable, context: AccountingContext): Promise<Result<void>>;
}
