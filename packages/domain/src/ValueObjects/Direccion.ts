import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface DireccionProps { value: string; }

export class Direccion extends ValueObject<DireccionProps> {
  private constructor(props: DireccionProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Direccion> {
    if (!value || value.trim().length === 0) return Result.fail<Direccion>('Direccion no puede estar vacio');
    return Result.ok<Direccion>(new Direccion({ value: value.trim() }));
  }
}
