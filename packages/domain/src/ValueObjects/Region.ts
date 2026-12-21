import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface RegionProps { value: string; }

export class Region extends ValueObject<RegionProps> {
  private constructor(props: RegionProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Region> {
    if (!value || value.trim().length === 0) return Result.fail<Region>('Region no puede estar vacio');
    return Result.ok<Region>(new Region({ value: value.trim() }));
  }
}
