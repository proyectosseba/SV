import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface VersionProps { value: number; }

export class Version extends ValueObject<VersionProps> {
  private constructor(props: VersionProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number = 1): Result<Version> {
    if (value < 1) return Result.fail<Version>('Version must be greater than 0');
    return Result.ok<Version>(new Version({ value }));
  }

  public increment(): Result<Version> {
    return Version.create(this.value + 1);
  }
}
