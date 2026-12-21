import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface PaisProps { value: string; }

export class Pais extends ValueObject<PaisProps> {
  private constructor(props: PaisProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Pais> {
    if (!value || value.trim().length === 0) return Result.fail<Pais>('Pais no puede estar vacio');
    return Result.ok<Pais>(new Pais({ value: value.trim() }));
  }
}
