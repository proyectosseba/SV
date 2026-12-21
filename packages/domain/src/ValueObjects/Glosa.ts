import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface GlosaProps { value: string; }

export class Glosa extends ValueObject<GlosaProps> {
  private constructor(props: GlosaProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Glosa> {
    if (!value || value.trim().length === 0) return Result.fail<Glosa>('La glosa no puede estar vacía');
    if (value.length > 255) return Result.fail<Glosa>('La glosa no puede exceder 255 caracteres');
    return Result.ok<Glosa>(new Glosa({ value: value.trim() }));
  }
}
