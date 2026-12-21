import { ValueObject } from '../Core/ValueObject';
import { Money, Result } from '@sv/shared';

export interface MontoProps { amount: Money; }

export abstract class MontoContable extends ValueObject<MontoProps> {
  protected constructor(props: MontoProps) { super(props); }
  get amount(): Money { return this.props.amount; }
}
