import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface CodigoPostalProps { value: string; }

export class CodigoPostal extends ValueObject<CodigoPostalProps> {
  private constructor(props: CodigoPostalProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<CodigoPostal> {
    if (!value || value.trim().length === 0) return Result.fail<CodigoPostal>('CodigoPostal no puede estar vacio');
    return Result.ok<CodigoPostal>(new CodigoPostal({ value: value.trim() }));
  }
}
