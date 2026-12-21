import { v4 as uuidv4, validate as uuidValidate } from 'uuid';
import { Result } from '../patterns/Result';

export class UUID {
  private readonly value: string;

  private constructor(value: string) {
    this.value = value;
  }

  public static create(): UUID {
    return new UUID(uuidv4());
  }

  public static fromString(id: string): Result<UUID> {
    if (!uuidValidate(id)) {
      return Result.fail<UUID>("Invalid UUID format.");
    }
    return Result.ok<UUID>(new UUID(id));
  }

  public getValue(): string {
    return this.value;
  }

  public equals(other: UUID): boolean {
    if (other === null || other === undefined) {
      return false;
    }
    return this.value === other.getValue();
  }
}
