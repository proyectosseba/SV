import { NombreBase } from './NombreBase';
import { Result } from '@sv/shared';

export class NombrePersona extends NombreBase {
  private constructor(value: string) { super({ value }); }
  
  public static create(value: string): Result<NombrePersona> {
    const validationResult = this.validate(value, 100);
    if (validationResult.isFailure) return Result.fail<NombrePersona>(validationResult.error as string);
    return Result.ok<NombrePersona>(new NombrePersona(validationResult.getValue()));
  }
}
