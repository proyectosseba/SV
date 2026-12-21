import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface CiudadProps { value: string; }

export class Ciudad extends ValueObject<CiudadProps> {
  private constructor(props: CiudadProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Ciudad> {
    if (!value || value.trim().length === 0) return Result.fail<Ciudad>('Ciudad no puede estar vacio');
    return Result.ok<Ciudad>(new Ciudad({ value: value.trim() }));
  }
}
