import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface PercentageProps { value: number; }

export class Percentage extends ValueObject<PercentageProps> {
  private constructor(props: PercentageProps) { super(props); }
  get value(): number { return this.props.value; }
  public static create(value: number): Result<Percentage> {
    if (value < 0 || value > 100) return Result.fail<Percentage>('Percentage must be between 0 and 100');
    return Result.ok<Percentage>(new Percentage({ value }));
  }
}
