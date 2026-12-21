import { Result } from '@sv/shared';
import { ValidationContext } from '../ValidationContext';

export interface IAccountingRule {
  validate(context: ValidationContext): Result<void>;
}
