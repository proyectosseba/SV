import { NombreBase } from './NombreBase';
import { Result } from '@sv/shared';

export class NombreEmpresa extends NombreBase {
  private constructor(value: string) { super({ value }); }
  
  public static create(value: string): Result<NombreEmpresa> {
    const validationResult = this.validate(value, 150);
    if (validationResult.isFailure) return Result.fail<NombreEmpresa>(validationResult.error as string);
    return Result.ok<NombreEmpresa>(new NombreEmpresa(validationResult.getValue()));
  }
}
